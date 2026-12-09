import {
  extractClientIp,
  isAnyCrawlerUserAgent,
  visitorTrackLimiter,
} from './_botGuard';
import { getCloudflareDb, requireSameOrigin, type PagesContext } from './_cfContext';
import { handleTrackVisitor } from './_core';
import { resolveVisitorIdentityFromHeaders } from './_geo';

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const originErr = requireSameOrigin(context.request);
  if (originErr) return originErr;

  // Skip D1 write entirely for crawlers/spiders so visitor counter is not inflated
  if (isAnyCrawlerUserAgent(context.request.headers.get('user-agent'))) {
    return new Response(JSON.stringify({ totalVisitors: null, skipped: true }), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store, max-age=0',
      },
    });
  }

  const ip = extractClientIp(context.request.headers);
  const limit = visitorTrackLimiter.check(ip);
  if (!limit.allowed) {
    return new Response(JSON.stringify({ totalVisitors: null, skipped: true }), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store, max-age=0',
      },
    });
  }

  const dbRes = await getCloudflareDb(context.env);
  if (dbRes.ok === false) return dbRes.response;

  const { request, env } = context;
  const identity = await resolveVisitorIdentityFromHeaders({
    cfConnectingIp: request.headers.get('cf-connecting-ip'),
    trueClientIp: request.headers.get('true-client-ip'),
    xForwardedFor: request.headers.get('x-forwarded-for'),
    xRealIp: request.headers.get('x-real-ip'),
    cfCountry: request.cf?.country || request.headers.get('cf-ipcountry'),
    cfRegion: request.cf?.region,
    vercelCountry: request.headers.get('x-vercel-ip-country'),
    vercelRegion: request.headers.get('x-vercel-ip-country-region'),
    appEngineCountry: request.headers.get('x-appengine-country'),
    appEngineRegion: request.headers.get('x-appengine-region'),
    salt: env?.VISITOR_IP_SALT,
  });

  return handleTrackVisitor(dbRes.db, identity);
}
