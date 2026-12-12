import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { requireAdminAccess, resolveAdminAccess } from './functions/api/_auth.ts';
import {
  collectD1MediaKeysFromBundle,
  detectValidImageMime,
  handleCreateVisitorRequest,
  handleDeleteAdmin,
  handleDeleteCollectionItem,
  handleDeleteVisitorRequest,
  handleGetAdminWorkspace,
  handleGetMedia,
  handleGetPublicBundle,
  handleGetVisitorStats,
  handleListAdmins,
  handleSaveChurchInfo,
  handleSyncAll,
  handleTrackVisitor,
  handleUpdateAdminStatsPerm,
  handleUpdateVisitorRequest,
  handleUploadMedia,
  handleUpsertAdmin,
  handleUpsertCollectionItem,
  rebuildPublicSnapshot,
  SAFE_MEDIA_KEY_REGEX,
} from './functions/api/_core.ts';
import {
  createD1MediaStore,
  ensureSchema,
  type SqlDb,
  type SqlPreparedStatement,
} from './functions/api/_db.ts';
import { resolveVisitorIdentityFromHeaders } from './functions/api/_geo.ts';
import {
  adminLimiter,
  clientIpLimiter,
  extractClientIp,
  isAnyCrawlerUserAgent,
  isBotFormSubmission,
  isSuspiciousAutomatedClient,
  mediaLimiter,
  publicBundleLimiter,
  SlidingWindowLimiter,
  verifyBrowserSameOriginAction,
  visitorRequestsLimiter,
  visitorTrackLimiter,
} from './functions/api/_botGuard.ts';
import {
  buildVisitorNotificationEmail,
  parseRecipients,
  resolveAdminPortalUrl,
  resolveSenderAddress,
  sanitizeMultiline,
  sanitizeSingleLine,
  sendResendEmail,
} from './functions/api/_visitorNotify.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

interface FirebasePublicConfig {
  apiKey?: string;
}

function loadFirebasePublicConfig(): FirebasePublicConfig {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as FirebasePublicConfig;
  } catch {
    return {};
  }
}

const firebasePublicConfig = loadFirebasePublicConfig();

function getFirebaseApiKey(): string {
  return process.env.VITE_FIREBASE_API_KEY || firebasePublicConfig.apiKey || '';
}

function isDisallowedIpAddress(ipRaw: string): boolean {
  const cleaned = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (cleaned.startsWith('::ffff:')) {
    return isDisallowedIpAddress(cleaned.slice(7));
  }
  const ipVer = net.isIP(cleaned);
  if (ipVer === 4) {
    const parts = cleaned.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }
  if (ipVer === 6) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true; // ULA fc00::/7
    if (
      cleaned.startsWith('fe8') ||
      cleaned.startsWith('fe9') ||
      cleaned.startsWith('fea') ||
      cleaned.startsWith('feb')
    ) {
      return true; // Link-local fe80::/10
    }
    if (cleaned.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

async function validateSafeRemoteSiteOrigin(rawUrl: string): Promise<string> {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('请输入线上部署网站地址。');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('线上网站地址格式无效，请填写完整网址（例如 https://your-site.pages.dev）。');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('出于安全校验要求，线上地址必须使用 https:// 协议。');
  }
  if (parsed.username || parsed.password) {
    throw new Error('网址中不能包含认证凭据。');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    throw new Error('不允许访问本机或内网保留地址。');
  }
  if (net.isIP(host) && isDisallowedIpAddress(host)) {
    throw new Error('不允许访问私有或保留 IP 地址。');
  }
  if (!net.isIP(host)) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(host, { all: true });
    } catch {
      throw new Error('无法解析该线上域名，请确认网址拼写正确。');
    }
    if (!records.length || records.some((r) => isDisallowedIpAddress(r.address))) {
      throw new Error('该域名解析指向受限或内网地址，已拒绝连接。');
    }
  }
  return parsed.origin;
}

function rewriteBundleMediaRefs(value: unknown, urlMap: Map<string, string>): unknown {
  if (urlMap.size === 0) return value;
  if (typeof value === 'string') {
    return urlMap.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteBundleMediaRefs(item, urlMap));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = rewriteBundleMediaRefs(v, urlMap);
    }
    return out;
  }
  return value;
}

async function autoPullFromLiveSiteIfNeeded(db: SqlDb): Promise<void> {
  try {
    const existing = await db
      .prepare('SELECT id FROM public_snapshot WHERE id = ? LIMIT 1')
      .bind('public_bundle')
      .first<{ id: string }>();
    if (existing) {
      return;
    }

    const sourceUrl = 'https://bethel-chiesa.pages.dev';
    const origin = await validateSafeRemoteSiteOrigin(sourceUrl);
    const bundleRes = await fetch(`${origin}/api/public-bundle`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BethelChurch-PreviewSync/1.0',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
    });
    if (!bundleRes.ok) return;
    const payload = (await bundleRes.json()) as {
      exists?: boolean;
      bundle?: Record<string, unknown> | null;
    };
    if (!payload?.exists || !payload.bundle || typeof payload.bundle !== 'object') {
      return;
    }
    const remoteBundle = payload.bundle;
    const mediaStore = createD1MediaStore(db);
    const mediaKeys = collectD1MediaKeysFromBundle(remoteBundle);
    for (const key of mediaKeys) {
      try {
        const mediaRes = await fetch(`${origin}/api/media/${encodeURIComponent(key)}`, {
          headers: {
            'User-Agent': 'BethelChurch-PreviewSync/1.0',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        });
        if (!mediaRes.ok) continue;
        const buf = new Uint8Array(await mediaRes.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) continue;
        const detected = detectValidImageMime(buf, mediaRes.headers.get('content-type') || '');
        if (!detected) continue;
        await mediaStore.put(key, buf, detected.mime);
      } catch {
        // ignore image error
      }
    }
    await handleSyncAll(db, remoteBundle);
    console.log('[AutoPull] Successfully pulled latest data from https://bethel-chiesa.pages.dev on startup.');
  } catch (err) {
    console.log('[AutoPull] Skipped or failed auto-pull on startup:', err instanceof Error ? err.message : err);
  }
}

function wrapNodeSqlite(sqliteDb: DatabaseSync): SqlDb {
  return {
    prepare(query: string): SqlPreparedStatement {
      let boundValues: SQLInputValue[] = [];
      const stmtObj: SqlPreparedStatement & { _query: string; _values: () => SQLInputValue[] } = {
        _query: query,
        _values: () => boundValues,
        bind(...values: unknown[]) {
          boundValues = values as SQLInputValue[];
          return stmtObj;
        },
        async first<T = Record<string, unknown>>(colName?: string) {
          const stmt = sqliteDb.prepare(query);
          const row = stmt.get(...boundValues) as Record<string, unknown> | undefined;
          if (!row) return null;
          if (colName) {
            return (row[colName] as T) ?? null;
          }
          return row as T;
        },
        async all<T = Record<string, unknown>>() {
          const stmt = sqliteDb.prepare(query);
          const rows = stmt.all(...boundValues) as T[];
          return { results: rows };
        },
        async run() {
          const stmt = sqliteDb.prepare(query);
          const info = stmt.run(...boundValues);
          return {
            success: true,
            meta: { changes: Number(info.changes ?? 0) },
          };
        },
      };
      return stmtObj;
    },
    async batch(statements: SqlPreparedStatement[]) {
      const results: unknown[] = [];
      sqliteDb.exec('BEGIN');
      try {
        for (const s of statements) {
          const internal = s as SqlPreparedStatement & {
            _query?: string;
            _values?: () => SQLInputValue[];
          };
          if (internal._query && internal._values) {
            const stmt = sqliteDb.prepare(internal._query);
            const info = stmt.run(...internal._values());
            results.push({ success: true, meta: { changes: Number(info.changes ?? 0) } });
          } else {
            results.push(await s.run());
          }
        }
        sqliteDb.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure
        }
        throw err;
      }
    },
    async exec(query: string) {
      sqliteDb.exec(query);
      return {};
    },
  };
}

async function sendWebResponse(res: Response, webRes: globalThis.Response): Promise<void> {
  res.status(webRes.status);
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.send(buf);
}

async function startServer(): Promise<void> {
  const localDataDir = path.resolve(__dirname, '.local-data');
  fs.mkdirSync(localDataDir, { recursive: true });
  const sqliteRaw = new DatabaseSync(path.join(localDataDir, 'bethel-church.sqlite'));
  sqliteRaw.exec('PRAGMA journal_mode = WAL;');
  const db = wrapNodeSqlite(sqliteRaw);
  await ensureSchema(db, sqliteRaw);

  // Pull initial data from live site only if local preview SQLite is completely empty
  await autoPullFromLiveSiteIfNeeded(db);

  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  const notifyIpWindowMap = new Map<string, number[]>();
  const notifyGlobalTimestamps: number[] = [];
  const NOTIFY_IP_WINDOW_MS = 10 * 60 * 1000;
  const NOTIFY_MAX_PER_IP = 5;
  const NOTIFY_GLOBAL_WINDOW_MS = 60 * 60 * 1000;
  const NOTIFY_MAX_GLOBAL = 60;

  const isRateLimited = (ipHash: string): boolean => {
    const now = Date.now();
    const ipRecent = (notifyIpWindowMap.get(ipHash) ?? []).filter(
      (ts) => now - ts < NOTIFY_IP_WINDOW_MS
    );
    if (ipRecent.length >= NOTIFY_MAX_PER_IP) {
      notifyIpWindowMap.set(ipHash, ipRecent);
      return true;
    }
    while (
      notifyGlobalTimestamps.length > 0 &&
      now - notifyGlobalTimestamps[0] >= NOTIFY_GLOBAL_WINDOW_MS
    ) {
      notifyGlobalTimestamps.shift();
    }
    if (notifyGlobalTimestamps.length >= NOTIFY_MAX_GLOBAL) return true;
    ipRecent.push(now);
    if (notifyIpWindowMap.size > 2000) {
      const first = notifyIpWindowMap.keys().next().value;
      if (first) notifyIpWindowMap.delete(first);
    }
    notifyIpWindowMap.set(ipHash, ipRecent);
    notifyGlobalTimestamps.push(now);
    return false;
  };

  const jsonBodyParser = express.json({ limit: '4mb' });
  const smallJsonParser = express.json({ limit: '16kb' });

  const resolveReqIdentity = (req: Request) =>
    resolveVisitorIdentityFromHeaders({
      cfConnectingIp: typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'] : null,
      trueClientIp: typeof req.headers['true-client-ip'] === 'string' ? req.headers['true-client-ip'] : null,
      xForwardedFor:
        typeof req.headers['x-forwarded-for'] === 'string'
          ? req.headers['x-forwarded-for']
          : Array.isArray(req.headers['x-forwarded-for'])
            ? req.headers['x-forwarded-for'].join(',')
            : null,
      xRealIp: typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'] : null,
      remoteIp: req.ip || req.socket.remoteAddress || '',
      cfCountry: typeof req.headers['cf-ipcountry'] === 'string' ? req.headers['cf-ipcountry'] : null,
      vercelCountry:
        typeof req.headers['x-vercel-ip-country'] === 'string'
          ? req.headers['x-vercel-ip-country']
          : null,
      vercelRegion:
        typeof req.headers['x-vercel-ip-country-region'] === 'string'
          ? req.headers['x-vercel-ip-country-region']
          : null,
      appEngineCountry:
        typeof req.headers['x-appengine-country'] === 'string'
          ? req.headers['x-appengine-country']
          : null,
      appEngineRegion:
        typeof req.headers['x-appengine-region'] === 'string'
          ? req.headers['x-appengine-region']
          : null,
      salt: process.env.VISITOR_IP_SALT,
    });

  const notifyMailerLimiter = new SlidingWindowLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 2,
  });

  const getReqIp = (req: Request): string => {
    const extracted = extractClientIp({
      get(name: string) {
        return req.get(name) ?? null;
      },
    });
    if (extracted !== 'unknown') return extracted;
    return req.ip || req.socket.remoteAddress || 'unknown';
  };

  const enforceRateLimit = (
    res: Response,
    decision: { allowed: boolean; retryAfterSeconds: number },
    message = '请求过于频繁，请稍后再试。'
  ): boolean => {
    if (decision.allowed) return true;
    res.setHeader('Retry-After', String(Math.max(1, decision.retryAfterSeconds)));
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.status(429).json({ ok: false, error: message });
    return false;
  };

  const verifySameOrigin = (req: Request, res: Response): boolean => {
    const hostHeader = req.get('x-forwarded-host') || req.get('host');
    const ok = verifyBrowserSameOriginAction({
      originHeader: req.get('origin'),
      refererHeader: req.get('referer'),
      hostHeader,
      secFetchSite: req.get('sec-fetch-site'),
    });
    if (!ok) {
      res.status(403).json({ ok: false, error: '非法请求来源。' });
      return false;
    }
    return true;
  };

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (isSuspiciousAutomatedClient(req.get('user-agent'))) {
      res.status(403).json({ ok: false, error: '访问被拒绝：检测到异常自动化请求。' });
      return;
    }

    if (req.path.startsWith('/admin/')) {
      if (!enforceRateLimit(res, adminLimiter.check(getReqIp(req)))) {
        return;
      }
    }

    next();
  });

  const authorizeExpressAdmin = async (
    req: Request,
    res: Response,
    opts?: { checkOrigin?: boolean; requireMainAdmin?: boolean; requireVisitorStats?: boolean }
  ) => {
    if (opts?.checkOrigin && !verifySameOrigin(req, res)) {
      return null;
    }
    const authRes = await requireAdminAccess(db, {
      authHeader: req.get('authorization'),
      firebaseApiKey: getFirebaseApiKey(),
      requireMainAdmin: opts?.requireMainAdmin,
      requireVisitorStats: opts?.requireVisitorStats,
    });
    if (authRes.ok === false) {
      res.status(authRes.status).json({ ok: false, error: authRes.message });
      return null;
    }
    return authRes.access;
  };

  // Public APIs
  app.get('/api/public-bundle', async (req: Request, res: Response) => {
    if (!enforceRateLimit(res, publicBundleLimiter.check(getReqIp(req)))) return;
    await sendWebResponse(res, await handleGetPublicBundle(db, req.get('if-none-match')));
  });

  app.get('/api/client-ip', async (req: Request, res: Response) => {
    if (isAnyCrawlerUserAgent(req.get('user-agent'))) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (!verifySameOrigin(req, res)) return;
    if (!enforceRateLimit(res, clientIpLimiter.check(getReqIp(req)))) return;

    const identity = await resolveReqIdentity(req);
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.json(identity);
  });

  app.post('/api/visitor-track', async (req: Request, res: Response) => {
    if (!verifySameOrigin(req, res)) return;
    if (isAnyCrawlerUserAgent(req.get('user-agent'))) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({ totalVisitors: null, skipped: true });
      return;
    }
    if (!enforceRateLimit(res, visitorTrackLimiter.check(getReqIp(req)))) return;

    const identity = await resolveReqIdentity(req);
    await sendWebResponse(res, await handleTrackVisitor(db, identity));
  });

  app.post('/api/visitor-requests', smallJsonParser, async (req: Request, res: Response) => {
    if (!verifySameOrigin(req, res)) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }

    const botCheck = isBotFormSubmission(body);
    if (botCheck.isHoneypot) {
      res.json({ ok: true, skipped: true });
      return;
    }
    if (botCheck.tooFast) {
      res.status(400).json({ ok: false, error: '提交速度过快，请确认信息后再提交。' });
      return;
    }

    if (
      !enforceRateLimit(
        res,
        visitorRequestsLimiter.check(getReqIp(req)),
        '提交过于频繁，请稍后再试。'
      )
    ) {
      return;
    }

    const identity = await resolveReqIdentity(req);
    if (isRateLimited(identity.ipHash)) {
      res.status(429).json({ ok: false, error: '提交过于频繁，请稍后再试。' });
      return;
    }
    const hostHeader = req.get('x-forwarded-host') || req.get('host');
    const webRes = await handleCreateVisitorRequest(db, body, {
      resendApiKey: process.env.RESEND_API_KEY,
      notifyTo: process.env.VISITOR_NOTIFY_TO,
      notifyFrom: process.env.VISITOR_NOTIFY_FROM,
      appUrl: process.env.APP_URL,
      host: hostHeader || undefined,
      proto: req.get('x-forwarded-proto') || req.protocol,
    });
    await sendWebResponse(res, webRes);
  });

  // Media endpoints backed by SQLite / D1
  app.post(
    '/api/media/upload',
    express.raw({ type: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/octet-stream'], limit: '11mb' }),
    async (req: Request, res: Response) => {
      const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
      if (!access) return;
      const buf = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array(0);
      const webRes = await handleUploadMedia(
        db,
        buf,
        req.get('content-type') || ''
      );
      await sendWebResponse(res, webRes);
    }
  );

  app.get('/api/media/:key', async (req: Request, res: Response) => {
    if (!enforceRateLimit(res, mediaLimiter.check(getReqIp(req)))) return;
    const key = typeof req.params.key === 'string' ? req.params.key : '';
    await sendWebResponse(res, await handleGetMedia(db, key, req.get('if-none-match')));
  });

  // Admin Auth & Data APIs
  app.get('/api/admin/me', async (req: Request, res: Response) => {
    const roleRes = await resolveAdminAccess(db, {
      authHeader: req.get('authorization'),
      firebaseApiKey: getFirebaseApiKey(),
    });
    if (roleRes.ok === false) {
      res.status(roleRes.status).json({ error: roleRes.message });
      return;
    }
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.json(roleRes.access);
  });

  app.get('/api/admin/workspace', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res);
    if (!access) return;
    await sendWebResponse(res, await handleGetAdminWorkspace(db, access));
  });

  app.post('/api/admin/sync-all', jsonBodyParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }
    const webRes = await handleSyncAll(db, body);
    await sendWebResponse(res, webRes);
  });

  app.post('/api/admin/publish-bundle', jsonBodyParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const rebuilt = await rebuildPublicSnapshot(db);
    if (!rebuilt) {
      res.status(400).json({ ok: false, error: 'D1 中尚无基础教会信息，请先点击同步内容到云端。' });
      return;
    }
    res.json({ ok: true, ...rebuilt });
  });

  app.get('/api/admin/pull-from-site', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { requireMainAdmin: true });
    if (!access) return;
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.json({ ok: true, supported: true });
  });

  app.post('/api/admin/pull-from-site', smallJsonParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, {
      checkOrigin: true,
      requireMainAdmin: true,
    });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }

    let origin: string;
    try {
      origin = await validateSafeRemoteSiteOrigin(String(body.sourceUrl ?? ''));
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '线上网址无效。',
      });
      return;
    }

    let remoteBundle: Record<string, unknown>;
    try {
      const bundleRes = await fetch(`${origin}/api/public-bundle`, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'BethelChurch-PreviewSync/1.0',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      if (bundleRes.status >= 300 && bundleRes.status < 400) {
        const location = bundleRes.headers.get('location') || '';
        res.status(400).json({
          ok: false,
          error: location
            ? `线上地址发生跳转，请直接填写最终访问域名（${location}）。`
            : '线上地址发生跳转，请填写最终规范域名后再试。',
        });
        return;
      }
      if (!bundleRes.ok) {
        res.status(502).json({
          ok: false,
          error: `拉取线上接口失败（HTTP ${bundleRes.status}），请确认该域名已正常部署。`,
        });
        return;
      }
      const payload = (await bundleRes.json()) as {
        exists?: boolean;
        bundle?: Record<string, unknown> | null;
      };
      if (!payload?.exists || !payload.bundle || typeof payload.bundle !== 'object') {
        res.status(404).json({
          ok: false,
          error: '线上地址暂未返回公开快照数据，请确认该站点已完成内容同步。',
        });
        return;
      }
      remoteBundle = payload.bundle;
    } catch {
      res.status(502).json({
        ok: false,
        error: '连接线上地址超时或网络失败，请检查域名是否可公开访问。',
      });
      return;
    }

    const mediaStore = createD1MediaStore(db);
    const mediaKeys = collectD1MediaKeysFromBundle(remoteBundle);
    let pulledImages = 0;
    let skippedImages = 0;

    for (const key of mediaKeys) {
      try {
        const mediaRes = await fetch(`${origin}/api/media/${encodeURIComponent(key)}`, {
          headers: {
            'User-Agent': 'BethelChurch-PreviewSync/1.0',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(15_000),
        });
        if (!mediaRes.ok) {
          skippedImages += 1;
          continue;
        }
        const buf = new Uint8Array(await mediaRes.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) {
          skippedImages += 1;
          continue;
        }
        const detected = detectValidImageMime(buf, mediaRes.headers.get('content-type') || '');
        if (!detected) {
          skippedImages += 1;
          continue;
        }
        await mediaStore.put(key, buf, detected.mime);
        pulledImages += 1;
      } catch {
        skippedImages += 1;
      }
    }

    const syncRes = await handleSyncAll(db, remoteBundle);
    if (!syncRes.ok) {
      await sendWebResponse(res, syncRes);
      return;
    }
    const syncPayload = (await syncRes.json()) as Record<string, unknown>;
    res.json({
      ...syncPayload,
      pulledImages,
      skippedImages,
    });
  });

  app.post('/api/admin/push-to-site', smallJsonParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, {
      checkOrigin: true,
      requireMainAdmin: true,
    });
    if (!access) return;

    const authHeader = req.get('authorization') || '';
    if (!/^Bearer\s+\S+/i.test(authHeader)) {
      res.status(401).json({ ok: false, error: '缺少管理员身份令牌，请重新登录后重试。' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }

    let origin: string;
    try {
      origin = await validateSafeRemoteSiteOrigin(String(body.targetUrl ?? ''));
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '线上网址无效。',
      });
      return;
    }

    let snap = await db
      .prepare('SELECT bundle_json FROM public_snapshot WHERE id = ? LIMIT 1')
      .bind('public_bundle')
      .first<{ bundle_json: string }>();

    if (!snap?.bundle_json) {
      const rebuilt = await rebuildPublicSnapshot(db);
      if (rebuilt?.bundle) {
        snap = { bundle_json: JSON.stringify(rebuilt.bundle) };
      }
    }

    if (!snap?.bundle_json) {
      res.status(400).json({ ok: false, error: '本地预览库尚无内容可推送，请先保存一次内容。' });
      return;
    }

    let localBundle: Record<string, unknown>;
    try {
      localBundle = JSON.parse(snap.bundle_json) as Record<string, unknown>;
    } catch {
      res.status(500).json({ ok: false, error: '本地快照解析失败，请点击“保存本地修改”后再试。' });
      return;
    }

    const mediaStore = createD1MediaStore(db);
    const mediaKeys = collectD1MediaKeysFromBundle(localBundle);
    const urlMap = new Map<string, string>();
    let uploadedImages = 0;
    let reusedImages = 0;

    for (const key of mediaKeys) {
      if (!SAFE_MEDIA_KEY_REGEX.test(key)) continue;
      let existsOnRemote = false;
      try {
        const checkRes = await fetch(`${origin}/api/media/${encodeURIComponent(key)}`, {
          headers: {
            'User-Agent': 'BethelChurch-PreviewSync/1.0',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(12_000),
        });
        if (checkRes.status >= 300 && checkRes.status < 400) {
          const location = checkRes.headers.get('location') || '';
          res.status(400).json({
            ok: false,
            error: location
              ? `线上地址发生跳转，请直接填写最终域名（${location}）。`
              : '线上地址发生跳转，请填写最终规范域名后再试。',
          });
          return;
        }
        if (checkRes.ok) {
          existsOnRemote = true;
          reusedImages += 1;
        }
      } catch {
        existsOnRemote = false;
      }

      if (existsOnRemote) continue;

      const obj = await mediaStore.get(key);
      if (!obj) continue;

      try {
        const uploadRes = await fetch(`${origin}/api/media/upload`, {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            Origin: origin,
            'User-Agent': 'BethelChurch-PreviewSync/1.0',
            'Content-Type': obj.contentType,
          },
          body: Buffer.from(obj.bytes),
          redirect: 'manual',
          signal: AbortSignal.timeout(25_000),
        });

        const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
          ok?: boolean;
          url?: string;
          error?: string;
        };

        if (!uploadRes.ok || !uploadJson?.ok || !uploadJson.url) {
          const detail = uploadJson?.error || `HTTP ${uploadRes.status}`;
          res.status(502).json({
            ok: false,
            error: `推送图片 ${key} 到线上失败（${detail}）。如刚更新代码，请先推送部署一次后再使用一键直推。`,
          });
          return;
        }

        urlMap.set(`/api/media/${key}`, uploadJson.url);
        uploadedImages += 1;
      } catch {
        res.status(502).json({
          ok: false,
          error: `上传图片 ${key} 到线上超时或网络中断，请稍后重试。`,
        });
        return;
      }
    }

    const patchedBundle = rewriteBundleMediaRefs(localBundle, urlMap) as Record<string, unknown>;

    try {
      const syncRes = await fetch(`${origin}/api/admin/sync-all`, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          Origin: origin,
          'User-Agent': 'BethelChurch-PreviewSync/1.0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(patchedBundle),
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });

      const syncJson = (await syncRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };

      if (!syncRes.ok || !syncJson?.ok) {
        const detail = syncJson?.error || `HTTP ${syncRes.status}`;
        res.status(502).json({
          ok: false,
          error: `推送图文内容到线上 D1 失败（${detail}）。`,
        });
        return;
      }

      res.json({
        ok: true,
        uploadedImages,
        reusedImages,
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: '连接线上同步接口超时或网络失败，请检查域名是否可访问。',
      });
    }
  });

  app.put('/api/admin/church-info', jsonBodyParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }
    const webRes = await handleSaveChurchInfo(db, body);
    await sendWebResponse(res, webRes);
  });

  app.put('/api/admin/collection/:name', jsonBodyParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }
    const name = typeof req.params.name === 'string' ? req.params.name : '';
    const webRes = await handleUpsertCollectionItem(db, name, body);
    await sendWebResponse(res, webRes);
  });

  app.delete('/api/admin/collection/:name/:id', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const name = typeof req.params.name === 'string' ? req.params.name : '';
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const webRes = await handleDeleteCollectionItem(db, name, id);
    await sendWebResponse(res, webRes);
  });

  app.patch('/api/admin/visitor-requests/:id', smallJsonParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    await sendWebResponse(res, await handleUpdateVisitorRequest(db, id, body));
  });

  app.delete('/api/admin/visitor-requests/:id', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    await sendWebResponse(res, await handleDeleteVisitorRequest(db, id));
  });

  app.get('/api/admin/users', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { requireMainAdmin: true });
    if (!access) return;
    await sendWebResponse(res, await handleListAdmins(db));
  });

  app.post('/api/admin/users', smallJsonParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, {
      checkOrigin: true,
      requireMainAdmin: true,
    });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }
    await sendWebResponse(res, await handleUpsertAdmin(db, body));
  });

  app.patch('/api/admin/users/:uid', smallJsonParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, {
      checkOrigin: true,
      requireMainAdmin: true,
    });
    if (!access) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: '请求格式无效。' });
      return;
    }
    const uid = typeof req.params.uid === 'string' ? req.params.uid : '';
    await sendWebResponse(res, await handleUpdateAdminStatsPerm(db, uid, body));
  });

  app.delete('/api/admin/users/:uid', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, {
      checkOrigin: true,
      requireMainAdmin: true,
    });
    if (!access) return;
    const uid = typeof req.params.uid === 'string' ? req.params.uid : '';
    await sendWebResponse(res, await handleDeleteAdmin(db, access.uid, uid));
  });

  app.get('/api/admin/visitor-stats', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { requireVisitorStats: true });
    if (!access) return;
    await sendWebResponse(res, await handleGetVisitorStats(db));
  });

  // Email notification endpoints
  app.post('/api/notify-visitor', smallJsonParser, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    if (!verifySameOrigin(req, res)) return;

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ ok: false, error: 'Invalid payload' });
      return;
    }

    const botCheck = isBotFormSubmission(body);
    if (botCheck.isHoneypot) {
      res.json({ ok: true, skipped: true });
      return;
    }
    if (botCheck.tooFast) {
      res.status(400).json({ ok: false, error: '提交速度过快，请确认信息后再提交。' });
      return;
    }

    const name = sanitizeSingleLine(body.name, 80);
    const contact = sanitizeSingleLine(body.contact, 140);
    const intent = sanitizeSingleLine(body.intent, 100);
    const message = sanitizeMultiline(body.message, 1000);
    if (!name || contact.length < 5) {
      res.status(400).json({ ok: false, error: 'Missing required fields' });
      return;
    }

    if (
      !enforceRateLimit(
        res,
        notifyMailerLimiter.check(getReqIp(req)),
        '提交过于频繁，请稍后再试。'
      )
    ) {
      return;
    }
    const identity = await resolveReqIdentity(req);
    if (isRateLimited(identity.ipHash)) {
      res.status(429).json({ ok: false, skipped: true, reason: 'rate_limited' });
      return;
    }

    const apiKey = (process.env.RESEND_API_KEY || '').trim();
    if (!apiKey) {
      res.json({ ok: true, configured: false, sent: false });
      return;
    }

    const hostHeader = req.get('x-forwarded-host') || req.get('host');
    const to = parseRecipients(process.env.VISITOR_NOTIFY_TO);
    const from = resolveSenderAddress(process.env.VISITOR_NOTIFY_FROM);
    const adminUrl = resolveAdminPortalUrl(process.env.APP_URL, {
      host: hostHeader || undefined,
      proto: req.get('x-forwarded-proto') || req.protocol,
    });
    const email = buildVisitorNotificationEmail({
      payload: { name, contact, intent, message },
      adminUrl,
    });
    const result = await sendResendEmail({
      apiKey,
      from,
      to,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
    if (!result.ok) {
      res.status(502).json({ ok: false, configured: true, sent: false });
      return;
    }
    res.json({ ok: true, configured: true, sent: true });
  });

  app.get('/api/notify-visitor-status', async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res);
    if (!access) return;
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.json({
      configured: Boolean((process.env.RESEND_API_KEY || '').trim()),
      provider: 'Resend',
      recipients: parseRecipients(process.env.VISITOR_NOTIFY_TO),
      fromAddress: resolveSenderAddress(process.env.VISITOR_NOTIFY_FROM),
    });
  });

  app.post('/api/notify-visitor-test', smallJsonParser, async (req: Request, res: Response) => {
    const access = await authorizeExpressAdmin(req, res, { checkOrigin: true });
    if (!access) return;
    res.setHeader('Cache-Control', 'no-store, max-age=0');

    const apiKey = (process.env.RESEND_API_KEY || '').trim();
    if (!apiKey) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: '尚未配置服务端环境变量 RESEND_API_KEY，请先在环境变量或 Secrets 中配置后再测试。',
      });
      return;
    }

    const hostHeader = req.get('x-forwarded-host') || req.get('host');
    const recipients = parseRecipients(process.env.VISITOR_NOTIFY_TO);
    const fromAddress = resolveSenderAddress(process.env.VISITOR_NOTIFY_FROM);
    const adminUrl = resolveAdminPortalUrl(process.env.APP_URL, {
      host: hostHeader || undefined,
      proto: req.get('x-forwarded-proto') || req.protocol,
    });
    const email = buildVisitorNotificationEmail({
      payload: {
        name: '测试来访者（后台验证）',
        contact: access.email,
        message: '这是一条来自「来访留言与权限」后台的邮件推送测试记录。',
      },
      adminUrl,
      isTest: true,
    });
    const result = await sendResendEmail({
      apiKey,
      from: fromAddress,
      to: recipients,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
    if (!result.ok) {
      res.status(502).json({
        ok: false,
        configured: true,
        error: `邮件服务返回错误（${result.errorMessage || '发送失败'}），请检查 RESEND_API_KEY 与发件域名验证状态。`,
      });
      return;
    }
    res.json({ ok: true, configured: true, recipients });
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.parse.failed'
    ) {
      res.status(400).json({ ok: false, error: 'Invalid JSON body' });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1y',
        immutable: true,
      })
    );
    app.get('/{*splat}', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Not Found');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
