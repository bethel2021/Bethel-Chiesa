import type { SqlDb } from './_db';

export const DEFAULT_CHURCH_NAME = '基督教意大利伯特利教会';
export const DEFAULT_SHARE_IMAGE_PATH = '/wechat-share.jpg?v=2';

export interface AnnouncementPageMeta {
  id: string;
  churchName: string;
  title: string;
  description: string;
  shareUrl: string;
  imageUrl: string;
  imageMime: string | null;
  isDefaultImage: boolean;
}

interface AnnouncementMetaRow {
  id: string;
  title: string;
  summary: string;
  time: string;
  location: string;
  image: string;
}

export function escapeHtmlAttr(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeOrigin(rawOrigin: string): string {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fallback below
  }
  return 'https://betelitalia.org';
}

function detectShareImageMime(urlPath: string): string | null {
  const clean = urlPath.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  return null;
}

function resolveSafeShareImageUrl(
  rawImage: string,
  origin: string
): { url: string; mime: string | null; isDefault: boolean } {
  const defaultUrl = `${origin}${DEFAULT_SHARE_IMAGE_PATH}`;
  const trimmed = String(rawImage ?? '').trim();
  if (!trimmed) {
    return { url: defaultUrl, mime: 'image/jpeg', isDefault: true };
  }
  let candidate: string | null = null;
  // Reject data URIs / protocol-relative / javascript: / http:
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    candidate = `${origin}${trimmed}`;
  } else {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:') {
        candidate = parsed.toString();
      }
    } catch {
      candidate = null;
    }
  }
  if (!candidate) {
    return { url: defaultUrl, mime: 'image/jpeg', isDefault: true };
  }
  const mime = detectShareImageMime(candidate);
  // WeChat Moments link cards frequently drop WebP thumbnails; fall back to the proven church JPEG logo
  if (mime === 'image/webp') {
    return { url: defaultUrl, mime: 'image/jpeg', isDefault: true };
  }
  return { url: candidate, mime, isDefault: false };
}

function truncateText(text: string, maxLen: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

export async function lookupAnnouncementMeta(
  db: SqlDb,
  announcementId: string,
  rawOrigin: string
): Promise<AnnouncementPageMeta | null> {
  const trimmedId = String(announcementId ?? '').trim();
  if (!trimmedId || trimmedId.length > 120) {
    return null;
  }

  const row = await db
    .prepare(
      'SELECT id, title, summary, time, location, image FROM announcements WHERE id = ? LIMIT 1'
    )
    .bind(trimmedId)
    .first<AnnouncementMetaRow>();

  if (!row || !row.id) {
    return null;
  }

  let churchName = DEFAULT_CHURCH_NAME;
  try {
    const infoRow = await db
      .prepare('SELECT payload FROM church_info WHERE id = ? LIMIT 1')
      .bind('info')
      .first<{ payload: string }>();
    if (infoRow?.payload) {
      const parsed = JSON.parse(infoRow.payload) as { name?: unknown };
      if (typeof parsed?.name === 'string' && parsed.name.trim()) {
        churchName = parsed.name.trim();
      }
    }
  } catch {
    // Fallback to default church name
  }

  const safeOrigin = normalizeOrigin(rawOrigin);
  const title = truncateText(row.title || churchName, 90);
  const metaDetails = [row.time, row.location]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .join(' · ');
  const rawDescription =
    String(row.summary ?? '').trim() || metaDetails || `${churchName}最新家事公告`;
  const description = truncateText(rawDescription, 160);
  const shareUrl = `${safeOrigin}/?announcement=${encodeURIComponent(row.id)}`;
  const resolvedImage = resolveSafeShareImageUrl(row.image, safeOrigin);

  return {
    id: row.id,
    churchName,
    title,
    description,
    shareUrl,
    imageUrl: resolvedImage.url,
    imageMime: resolvedImage.mime,
    isDefaultImage: resolvedImage.isDefault,
  };
}

export function injectAnnouncementMetaIntoHtml(
  html: string,
  meta: AnnouncementPageMeta
): string {
  const escTitle = escapeHtmlAttr(meta.title);
  const escDesc = escapeHtmlAttr(meta.description);
  const escChurch = escapeHtmlAttr(meta.churchName);
  const escUrl = escapeHtmlAttr(meta.shareUrl);
  const escImage = escapeHtmlAttr(meta.imageUrl);

  let out = html;

  out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escTitle}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="description" content="${escDesc}" />`
  );
  out = out.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    () => `<link rel="canonical" href="${escUrl}" />`
  );
  out = out.replace(
    /<meta\s+itemprop="name"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta itemprop="name" content="${escTitle}" />`
  );
  out = out.replace(
    /<meta\s+itemprop="description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta itemprop="description" content="${escDesc}" />`
  );
  out = out.replace(
    /<meta\s+itemprop="image"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta itemprop="image" content="${escImage}" />`
  );
  out = out.replace(
    /<meta\s+property="og:site_name"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:site_name" content="${escChurch}" />`
  );
  out = out.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:url" content="${escUrl}" />`
  );
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:title" content="${escTitle}" />`
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:description" content="${escDesc}" />`
  );
  out = out.replace(
    /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:type" content="article" />`
  );
  out = out.replace(
    /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:image" content="${escImage}" />`
  );
  out = out.replace(
    /<meta\s+property="og:image:secure_url"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:image:secure_url" content="${escImage}" />`
  );

  if (!meta.isDefaultImage) {
    if (meta.imageMime) {
      out = out.replace(
        /<meta\s+property="og:image:type"\s+content="[^"]*"\s*\/?>/i,
        () => `<meta property="og:image:type" content="${escapeHtmlAttr(meta.imageMime!)}" />`
      );
    } else {
      out = out.replace(/\s*<meta\s+property="og:image:type"\s+content="[^"]*"\s*\/?>/i, '');
    }
    out = out.replace(/\s*<meta\s+property="og:image:width"\s+content="[^"]*"\s*\/?>/i, '');
    out = out.replace(/\s*<meta\s+property="og:image:height"\s+content="[^"]*"\s*\/?>/i, '');
    out = out.replace(
      /<meta\s+name="twitter:card"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="twitter:card" content="summary_large_image" />`
    );
  }

  out = out.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="twitter:title" content="${escTitle}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="twitter:description" content="${escDesc}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="twitter:image" content="${escImage}" />`
  );

  // Also update the hidden body thumbnail image used as a fallback by WeChat's share scraper
  out = out.replace(
    /<img(\s+[^>]*?)src="https:\/\/betelitalia\.org\/wechat-share\.jpg\?v=2"(\s+[^>]*?)alt="[^"]*"/i,
    (_m, before: string, middle: string) =>
      `<img${before}src="${escImage}"${middle}alt="${escTitle}"`
  );

  return out;
}
