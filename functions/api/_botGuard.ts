const PREVIEW_SYNC_UA_PREFIX = 'BethelChurch-PreviewSync/';

const SUSPICIOUS_SCRIPT_UA_REGEX =
  /\b(curl|wget|python-requests|python-urllib|aiohttp|httpx|scrapy|go-http-client|libwww-perl|httpclient|okhttp|postmanruntime|insomnia|zgrab|masscan|sqlmap|nikto|nuclei|gobuster|dirbuster|feroxbuster|ffuf|headlesschrome|phantomjs|slimerjs|playwright|puppeteer|bytespider|gptbot|ccbot|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|blexbot|dataforseobot|barkrowler)\b/i;

const BROAD_CRAWLER_UA_REGEX =
  /\b(bot|crawler|spider|slurp|googlebot|bingbot|baiduspider|yandex|duckduckbot|sogou|exabot|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegrambot|discordbot|applebot)\b/i;

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class SlidingWindowLimiter {
  private readonly store = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;

  constructor(options: { windowMs: number; maxRequests: number; maxKeys?: number }) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxKeys = options.maxKeys ?? 2000;
  }

  check(key: string): RateLimitDecision {
    const now = Date.now();
    const recent = (this.store.get(key) ?? []).filter((ts) => now - ts < this.windowMs);
    if (recent.length >= this.maxRequests) {
      this.store.set(key, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((this.windowMs - (now - oldest)) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    if (this.store.size >= this.maxKeys) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export const visitorRequestsLimiter = new SlidingWindowLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 5,
});

export const visitorTrackLimiter = new SlidingWindowLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 15,
});

export const clientIpLimiter = new SlidingWindowLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 20,
});

export const publicBundleLimiter = new SlidingWindowLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
});

export const mediaLimiter = new SlidingWindowLimiter({
  windowMs: 60 * 1000,
  maxRequests: 240,
});

export const adminLimiter = new SlidingWindowLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
});

export function extractClientIp(headers: { get(name: string): string | null }): string {
  const cfIp = headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const trueIp = headers.get('true-client-ip')?.trim();
  if (trueIp) return trueIp;
  const xff = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  const xReal = headers.get('x-real-ip')?.trim();
  return xReal || 'unknown';
}

const WECHAT_UA_PREFIX_REGEX = /^(wechat|weixin|micromessenger)/i;

export function isSuspiciousAutomatedClient(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? '').trim();
  if (!ua) {
    return true;
  }
  if (WECHAT_UA_PREFIX_REGEX.test(ua)) {
    return false;
  }
  if (ua.length < 8) {
    return true;
  }
  if (ua.startsWith(PREVIEW_SYNC_UA_PREFIX)) {
    return false;
  }
  return SUSPICIOUS_SCRIPT_UA_REGEX.test(ua);
}

export function isAnyCrawlerUserAgent(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? '').trim();
  if (!ua || ua.length < 8) return true;
  if (ua.startsWith(PREVIEW_SYNC_UA_PREFIX)) return false;
  return SUSPICIOUS_SCRIPT_UA_REGEX.test(ua) || BROAD_CRAWLER_UA_REGEX.test(ua);
}

export function hasLowCloudflareBotScore(cfData: unknown): boolean {
  if (!cfData || typeof cfData !== 'object') return false;
  const cf = cfData as {
    botManagement?: { score?: unknown; verifiedBot?: unknown };
    threatScore?: unknown;
  };
  if (cf.botManagement && typeof cf.botManagement.score === 'number') {
    if (cf.botManagement.verifiedBot === true) return false;
    if (cf.botManagement.score > 0 && cf.botManagement.score < 20) {
      return true;
    }
  }
  if (typeof cf.threatScore === 'number' && cf.threatScore >= 50) {
    return true;
  }
  return false;
}

export function verifyBrowserSameOriginAction(params: {
  originHeader?: string | null;
  refererHeader?: string | null;
  hostHeader?: string | null;
  secFetchSite?: string | null;
}): boolean {
  const secFetch = (params.secFetchSite ?? '').trim().toLowerCase();
  if (secFetch === 'cross-site') {
    return false;
  }

  const expectedHost = (params.hostHeader ?? '').split(',')[0].trim().toLowerCase();
  if (!expectedHost) {
    return false;
  }

  const originRaw = (params.originHeader ?? '').trim();
  if (originRaw) {
    try {
      return new URL(originRaw).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }

  const refererRaw = (params.refererHeader ?? '').trim();
  if (refererRaw) {
    try {
      return new URL(refererRaw).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }

  return false;
}

export function isBotFormSubmission(body: Record<string, unknown>): {
  isHoneypot: boolean;
  tooFast: boolean;
} {
  const hp1 = typeof body.honeypot === 'string' && body.honeypot.trim().length > 0;
  const hp2 = typeof body.website === 'string' && body.website.trim().length > 0;
  if (hp1 || hp2) {
    return { isHoneypot: true, tooFast: false };
  }

  if (typeof body.formRenderedAt === 'number' && Number.isFinite(body.formRenderedAt)) {
    const elapsed = Date.now() - body.formRenderedAt;
    if (elapsed < 900 || elapsed > 24 * 60 * 60 * 1000) {
      return { isHoneypot: false, tooFast: true };
    }
  }

  return { isHoneypot: false, tooFast: false };
}

export function rateLimitExceededResponse(
  retryAfterSeconds: number,
  message = '请求过于频繁，请稍后再试。'
): Response {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status: 429,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'retry-after': String(Math.max(1, retryAfterSeconds)),
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}
