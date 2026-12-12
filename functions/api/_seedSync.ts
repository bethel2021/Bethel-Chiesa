import type { CloudflarePagesEnv } from './_cfContext';
import {
  collectD1MediaKeysFromBundle,
  detectValidImageMime,
  handleSyncAll,
  SAFE_MEDIA_KEY_REGEX,
} from './_core';
import { createD1MediaStore, type SqlDb } from './_db';

interface SeedBundleManifest {
  seedId?: unknown;
  version?: unknown;
  bundle?: unknown;
}

const SAFE_SEED_ID_REGEX = /^seed-[a-zA-Z0-9_-]{8,64}$/;

let checkedSeedIdInIsolate: string | null = null;
let syncPromiseInFlight: Promise<boolean> | null = null;

export function isSeedSyncCheckedInIsolate(): boolean {
  return checkedSeedIdInIsolate !== null;
}

export async function fetchSeedMediaAsset(
  env: CloudflarePagesEnv | undefined,
  key: string
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!env?.ASSETS || typeof env.ASSETS.fetch !== 'function') return null;
  if (!SAFE_MEDIA_KEY_REGEX.test(key)) return null;
  try {
    const assetRes = await env.ASSETS.fetch(
      new Request(`https://assets.local/seed-data/media/${encodeURIComponent(key)}`, {
        method: 'GET',
      })
    );
    if (!assetRes.ok) return null;
    const buf = new Uint8Array(await assetRes.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) return null;
    const detected = detectValidImageMime(buf, assetRes.headers.get('content-type') || '');
    if (!detected) return null;
    return { bytes: buf, mime: detected.mime };
  } catch {
    return null;
  }
}

export async function ensureSeedSyncedFromAssets(
  env: CloudflarePagesEnv | undefined,
  db: SqlDb
): Promise<boolean> {
  const assets = env?.ASSETS;
  if (!assets || typeof assets.fetch !== 'function') {
    return false;
  }

  if (syncPromiseInFlight) {
    return await syncPromiseInFlight;
  }

  syncPromiseInFlight = (async (): Promise<boolean> => {
    let manifest: SeedBundleManifest;
    try {
      const res = await assets.fetch(
        new Request('https://assets.local/seed-data/bundle.json', { method: 'GET' })
      );
      if (!res.ok) {
        checkedSeedIdInIsolate = 'none';
        return false;
      }
      manifest = (await res.json()) as SeedBundleManifest;
    } catch {
      return false;
    }

    const seedId = typeof manifest.seedId === 'string' ? manifest.seedId.trim() : '';
    if (
      !SAFE_SEED_ID_REGEX.test(seedId) ||
      !manifest.bundle ||
      typeof manifest.bundle !== 'object' ||
      Array.isArray(manifest.bundle)
    ) {
      checkedSeedIdInIsolate = 'invalid';
      return false;
    }

    if (checkedSeedIdInIsolate === seedId) {
      return false;
    }

    const migrationId = `seed_applied:${seedId}`;
    const alreadyApplied = await db
      .prepare('SELECT id FROM app_migrations WHERE id = ? LIMIT 1')
      .bind(migrationId)
      .first<{ id: string }>();

    if (alreadyApplied) {
      checkedSeedIdInIsolate = seedId;
      return false;
    }

    const bundleObj = manifest.bundle as Record<string, unknown>;
    const mediaKeys = collectD1MediaKeysFromBundle(bundleObj);
    const mediaStore = createD1MediaStore(db);

    for (const key of mediaKeys) {
      try {
        const exists = await db
          .prepare('SELECT key FROM media_files WHERE key = ? LIMIT 1')
          .bind(key)
          .first<{ key: string }>();
        if (exists) continue;
        const asset = await fetchSeedMediaAsset(env, key);
        if (asset) {
          await mediaStore.put(key, asset.bytes, asset.mime);
        }
      } catch {
        // Continue best-effort for individual media assets
      }
    }

    const syncRes = await handleSyncAll(db, bundleObj);
    if (!syncRes.ok) {
      return false;
    }

    await db
      .prepare('INSERT OR IGNORE INTO app_migrations (id, applied_at) VALUES (?, ?)')
      .bind(migrationId, new Date().toISOString())
      .run();

    checkedSeedIdInIsolate = seedId;
    return true;
  })().finally(() => {
    syncPromiseInFlight = null;
  });

  return await syncPromiseInFlight;
}
