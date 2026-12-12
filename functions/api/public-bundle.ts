import {
  extractClientIp,
  publicBundleLimiter,
  rateLimitExceededResponse,
} from './_botGuard';
import {
  getCloudflareDb,
  getWorkersDefaultCache,
  purgePublicBundleEdgeCache,
  type PagesContext,
} from './_cfContext';
import { handleGetPublicBundle } from './_core';
import {
  ensureSeedSyncedFromAssets,
  isSeedSyncCheckedInIsolate,
} from './_seedSync';

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const edgeCache = getWorkersDefaultCache();
  let cacheRequest: Request | null = null;
  const ifNoneMatch = context.request.headers.get('if-none-match');

  let preloadedDb: Awaited<ReturnType<typeof getCloudflareDb>> | null = null;
  let appliedNewSeed = false;

  if (!isSeedSyncCheckedInIsolate()) {
    preloadedDb = await getCloudflareDb(context.env);
    if (preloadedDb.ok === false) return preloadedDb.response;
    appliedNewSeed = await ensureSeedSyncedFromAssets(context.env, preloadedDb.db);
    if (appliedNewSeed) {
      purgePublicBundleEdgeCache(context.request, context.waitUntil);
    }
  }

  if (edgeCache && !appliedNewSeed) {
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
              'cache-control': 'public, max-age=0, s-maxage=10, must-revalidate',
            },
          });
        }
        return cached;
      }
    } catch {
      cacheRequest = null;
    }
  } else if (edgeCache) {
    try {
      const canonicalUrl = new URL(context.request.url);
      canonicalUrl.search = '';
      cacheRequest = new Request(canonicalUrl.toString(), { method: 'GET' });
    } catch {
      cacheRequest = null;
    }
  }

  const ip = extractClientIp(context.request.headers);
  const limit = publicBundleLimiter.check(ip);
  if (!limit.allowed) {
    return rateLimitExceededResponse(limit.retryAfterSeconds);
  }

  const dbRes = preloadedDb ?? (await getCloudflareDb(context.env));
  if (dbRes.ok === false) return dbRes.response;

  const response = await handleGetPublicBundle(dbRes.db, ifNoneMatch);
  if (edgeCache && cacheRequest && response.status === 200) {
    const bodyText = await response.text();
    const edgeHeaders = new Headers(response.headers);
    if (edgeHeaders.has('etag')) {
      edgeHeaders.set(
        'cache-control',
        'public, max-age=0, s-maxage=10, must-revalidate'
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
