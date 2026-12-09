import {
  authorizeCloudflareAdmin,
  parseJsonObjectBody,
  purgePublicBundleEdgeCache,
  type PagesContext,
} from '../_cfContext';
import { handleSaveChurchInfo } from '../_core';

export async function onRequestPut(context: PagesContext): Promise<Response> {
  const auth = await authorizeCloudflareAdmin(context, { checkOrigin: true });
  if (auth.ok === false) return auth.response;

  const bodyRes = await parseJsonObjectBody(context.request);
  if (bodyRes.ok === false) return bodyRes.response;

  const res = await handleSaveChurchInfo(auth.db, bodyRes.body);
  if (res.ok) {
    purgePublicBundleEdgeCache(context.request, context.waitUntil);
  }
  return res;
}
