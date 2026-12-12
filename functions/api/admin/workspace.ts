import {
  authorizeCloudflareAdmin,
  purgePublicBundleEdgeCache,
  type PagesContext,
} from '../_cfContext';
import { handleGetAdminWorkspace } from '../_core';
import { ensureSeedSyncedFromAssets } from '../_seedSync';

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const auth = await authorizeCloudflareAdmin(context);
  if (auth.ok === false) return auth.response;
  const applied = await ensureSeedSyncedFromAssets(context.env, auth.db);
  if (applied) {
    purgePublicBundleEdgeCache(context.request, context.waitUntil);
  }
  return handleGetAdminWorkspace(auth.db, auth.access);
}
