import {
  injectAnnouncementMetaIntoHtml,
  lookupAnnouncementMeta,
} from './api/_announcementMeta';
import { getCloudflareDb, type PagesContext } from './api/_cfContext';

interface RootPagesContext extends PagesContext {
  next: () => Promise<Response>;
}

export async function onRequestGet(context: RootPagesContext): Promise<Response> {
  let announcementId = '';
  let origin = '';
  try {
    const url = new URL(context.request.url);
    announcementId = (url.searchParams.get('announcement') ?? '').trim();
    origin = url.origin;
  } catch {
    return context.next();
  }

  // Normal homepage visits bypass D1 completely
  if (!announcementId || !context.env?.DB) {
    return context.next();
  }

  const baseResponse = await context.next();
  const contentType = (baseResponse.headers.get('content-type') ?? '').toLowerCase();
  if (!baseResponse.ok || !contentType.includes('text/html')) {
    return baseResponse;
  }

  try {
    const dbRes = await getCloudflareDb(context.env);
    if (dbRes.ok === false) {
      return baseResponse;
    }

    const meta = await lookupAnnouncementMeta(dbRes.db, announcementId, origin);
    if (!meta) {
      return baseResponse;
    }

    const html = await baseResponse.clone().text();
    const rewrittenHtml = injectAnnouncementMetaIntoHtml(html, meta);

    const headers = new Headers(baseResponse.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', 'public, max-age=0, must-revalidate');
    headers.delete('content-length');
    headers.delete('etag');
    headers.delete('content-encoding');

    return new Response(rewrittenHtml, {
      status: baseResponse.status,
      statusText: baseResponse.statusText,
      headers,
    });
  } catch {
    return baseResponse;
  }
}
