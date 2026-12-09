import {
  extractClientIp,
  isBotFormSubmission,
  rateLimitExceededResponse,
  SlidingWindowLimiter,
  verifyBrowserSameOriginAction,
} from './_botGuard';
import {
  buildVisitorNotificationEmail,
  parseRecipients,
  resolveAdminPortalUrl,
  resolveSenderAddress,
  sanitizeMultiline,
  sanitizeSingleLine,
  sendResendEmail,
} from './_visitorNotify';

interface NotifyEnv {
  RESEND_API_KEY?: string;
  VISITOR_NOTIFY_TO?: string;
  VISITOR_NOTIFY_FROM?: string;
  APP_URL?: string;
}

const notifyLimiter = new SlidingWindowLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 2,
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}

export async function onRequestPost(context: {
  request: Request;
  env?: NotifyEnv;
}): Promise<Response> {
  const { request, env } = context;

  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const originAllowed = verifyBrowserSameOriginAction({
    originHeader: request.headers.get('origin'),
    refererHeader: request.headers.get('referer'),
    hostHeader: host,
    secFetchSite: request.headers.get('sec-fetch-site'),
  });
  if (!originAllowed) {
    return jsonResponse({ ok: false, error: 'Forbidden origin' }, 403);
  }

  let rawBody: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ ok: false, error: 'Invalid payload' }, 400);
    }
    rawBody = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const botCheck = isBotFormSubmission(rawBody);
  if (botCheck.isHoneypot) {
    return jsonResponse({ ok: true, skipped: true });
  }
  if (botCheck.tooFast) {
    return jsonResponse({ ok: false, error: '提交速度过快，请确认信息后再提交。' }, 400);
  }

  const name = sanitizeSingleLine(rawBody.name, 80);
  const contact = sanitizeSingleLine(rawBody.contact, 140);
  const intent = sanitizeSingleLine(rawBody.intent, 100);
  const message = sanitizeMultiline(rawBody.message, 1000);

  if (!name || contact.length < 5) {
    return jsonResponse({ ok: false, error: 'Missing required fields' }, 400);
  }

  const ipKey = extractClientIp(request.headers);
  const limit = notifyLimiter.check(ipKey);
  if (!limit.allowed) {
    return rateLimitExceededResponse(limit.retryAfterSeconds, '提交过于频繁，请稍后再试。');
  }

  const apiKey = typeof env?.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  if (!apiKey) {
    return jsonResponse({ ok: true, configured: false, sent: false });
  }

  const to = parseRecipients(env?.VISITOR_NOTIFY_TO);
  const from = resolveSenderAddress(env?.VISITOR_NOTIFY_FROM);
  const adminUrl = resolveAdminPortalUrl(env?.APP_URL, {
    host: host || undefined,
    proto: request.headers.get('x-forwarded-proto') || 'https',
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
    return jsonResponse({ ok: false, configured: true, sent: false }, 502);
  }

  return jsonResponse({ ok: true, configured: true, sent: true });
}
