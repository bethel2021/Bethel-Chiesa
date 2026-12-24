import type { PagesContext } from './_cfContext';
import {
  adminLimiter,
  extractClientIp,
  hasLowCloudflareBotScore,
  isSuspiciousAutomatedClient,
  rateLimitExceededResponse,
} from './_botGuard';

interface MiddlewareContext extends PagesContext {
  next: () => Promise<Response>;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function onRequest(context: MiddlewareContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const ua = request.headers.get('user-agent');
  const isAdminPath = url.pathname.startsWith('/api/admin/');

  if (isSuspiciousAutomatedClient(ua)) {
    return new Response(
      JSON.stringify({ ok: false, error: '访问被拒绝：检测到异常自动化请求。' }),
      {
        status: 403,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store, max-age=0',
          'x-robots-tag': 'noindex, nofollow',
        },
      }
    );
  }

  const hasBearerAuth = (request.headers.get('authorization') ?? '').startsWith('Bearer ');
  const isAdminMutation =
    hasBearerAuth && (isAdminPath || url.pathname === '/api/media/upload');

  if (!isAdminMutation && hasLowCloudflareBotScore(request.cf) && MUTATION_METHODS.has(request.method)) {
    return new Response(
      JSON.stringify({ ok: false, error: '请求未通过自动化安全校验，请刷新页面后重试。' }),
      {
        status: 403,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store, max-age=0',
          'x-robots-tag': 'noindex, nofollow',
        },
      }
    );
  }

  if (isAdminPath) {
    const ip = extractClientIp(request.headers);
    const limit = adminLimiter.check(ip);
    if (!limit.allowed) {
      return rateLimitExceededResponse(limit.retryAfterSeconds);
    }
  }

  const response = await context.next();
  const nextHeaders = new Headers(response.headers);
  if (!url.pathname.startsWith('/api/media/')) {
    nextHeaders.set('x-robots-tag', 'noindex, nofollow');
  }
  nextHeaders.set('x-content-type-options', 'nosniff');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders,
  });
}
