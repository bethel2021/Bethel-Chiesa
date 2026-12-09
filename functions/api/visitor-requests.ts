import { jsonResponse } from './_auth';
import {
  extractClientIp,
  isBotFormSubmission,
  rateLimitExceededResponse,
  visitorRequestsLimiter,
} from './_botGuard';
import {
  getCloudflareDb,
  parseJsonObjectBody,
  requireSameOrigin,
  type PagesContext,
} from './_cfContext';
import { handleCreateVisitorRequest } from './_core';

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const originErr = requireSameOrigin(context.request);
  if (originErr) return originErr;

  const bodyRes = await parseJsonObjectBody(context.request);
  if (bodyRes.ok === false) return bodyRes.response;

  const botCheck = isBotFormSubmission(bodyRes.body);
  if (botCheck.isHoneypot) {
    return jsonResponse({ ok: true, skipped: true });
  }
  if (botCheck.tooFast) {
    return jsonResponse(
      { ok: false, error: '提交速度过快，请核对填写内容后再提交。' },
      400
    );
  }

  const ipKey = extractClientIp(context.request.headers);
  const limit = visitorRequestsLimiter.check(ipKey);
  if (!limit.allowed) {
    return rateLimitExceededResponse(
      limit.retryAfterSeconds,
      '提交过于频繁，请稍后再试。'
    );
  }

  const dbRes = await getCloudflareDb(context.env);
  if (dbRes.ok === false) return dbRes.response;

  const host =
    context.request.headers.get('x-forwarded-host') || context.request.headers.get('host') || undefined;
  const proto = context.request.headers.get('x-forwarded-proto') || 'https';

  return handleCreateVisitorRequest(dbRes.db, bodyRes.body, {
    resendApiKey: context.env?.RESEND_API_KEY,
    notifyTo: context.env?.VISITOR_NOTIFY_TO,
    notifyFrom: context.env?.VISITOR_NOTIFY_FROM,
    appUrl: context.env?.APP_URL,
    host,
    proto,
  });
}
