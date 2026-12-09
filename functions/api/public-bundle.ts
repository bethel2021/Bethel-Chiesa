import {
  extractClientIp,
  publicBundleLimiter,
  rateLimitExceededResponse,
} from './_botGuard';
import {
  getCloudflareDb,
  getWorkersDefaultCache,
  type PagesContext,
} from './_cfContext';
import { handleGetPublicBundle } from './_core';

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const edgeCache = getWorkersDefaultCache();
  let cacheRequest: Request | null = null;
  const ifNoneMatch = context.request.headers.get('if-none-match');

  if (edgeCache) {
    try {
      const canonicalUrl = new URL(context.request.url);
      canonicalUrl.search = '';
      cacheRequest = new Request(canonicalUrl.toString(), { method: 'GET' });
      const cached = await edgeCache.match(cacheRequest);
      if (cached) {
        const cachedEtag = cached.headers.get('etag');
        if (cachedEtag && ifNoneMatch && ifNoneMatch.includes(cachedEtag)) {
          return new Response(null, {
            status: 304,
            headers: {
              etag: cachedEtag,
              'cache-control': 'public, max-age=15, s-maxage=120, stale-while-revalidate=60',
            },
          });
        }
        return cached;
      }
    } catch {
      cacheRequest = null;
    }
  }

  const ip = extractClientIp(context.request.headers);
  const limit = publicBundleLimiter.check(ip);
  if (!limit.allowed) {
    return rateLimitExceededResponse(limit.retryAfterSeconds);
  }

  const dbRes = await getCloudflareDb(context.env);
  if (dbRes.ok === false) return dbRes.response;

  const response = await handleGetPublicBundle(dbRes.db);
  if (edgeCache && cacheRequest && response.status === 200) {
    const bodyText = await response.text();
    const edgeHeaders = new Headers(response.headers);
    if (edgeHeaders.has('etag')) {
      edgeHeaders.set(
        'cache-control',
        'public, max-age=15, s-maxage=120, stale-while-revalidate=60'
      );
      const cachedResponse = new Response(bodyText, {
        status: response.status,
        headers: edgeHeaders,
      });
      const putJob = edgeCache.put(cacheRequest, cachedResponse.clone()).catch(() => undefined);
      if (typeof context.waitUntil === 'function') {
        context.waitUntil(putJob);
      } else {
        void putJob;
      }
      return cachedResponse;
    }
    return new Response(bodyText, { status: response.status, headers: response.headers });
  }

  return response;
}
