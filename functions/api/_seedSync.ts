import {
  detectValidImageMime,
  handleSyncAll,
  SAFE_MEDIA_KEY_REGEX,
} from './_core';
import { createD1MediaStore, type SqlDb } from './_db';
import { EMBEDDED_DEPLOY_SEED } from './_seedSnapshot';

let checkedSeedIdInIsolate: string | null = null;
let syncPromiseInFlight: Promise<boolean> | null = null;

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function isSeedSyncCheckedInIsolate(): boolean {
  return checkedSeedIdInIsolate === EMBEDDED_DEPLOY_SEED.seedId;
}

export function getEmbeddedSeedMedia(
  key: string
): { bytes: Uint8Array; mime: string } | null {
  if (!SAFE_MEDIA_KEY_REGEX.test(key)) return null;
  const entry = EMBEDDED_DEPLOY_SEED.media?.[key];
  if (!entry || typeof entry.base64 !== 'string' || !entry.base64) return null;
  try {
    const bytes = decodeBase64Bytes(entry.base64);
    const detected = detectValidImageMime(bytes, entry.contentType || '');
    if (!detected) return null;
    return { bytes, mime: detected.mime };
  } catch {
    return null;
  }
}

export async function ensureSeedSyncedFromDeploy(db: SqlDb): Promise<boolean> {
  const seedId = EMBEDDED_DEPLOY_SEED.seedId;
  if (!seedId || checkedSeedIdInIsolate === seedId) {
    return false;
  }

  if (syncPromiseInFlight) {
    return await syncPromiseInFlight;
  }

  syncPromiseInFlight = (async (): Promise<boolean> => {
    const migrationId = `seed_applied:${seedId}`;
    const alreadyApplied = await db
      .prepare('SELECT id FROM app_migrations WHERE id = ? LIMIT 1')
      .bind(migrationId)
      .first<{ id: string }>();

    if (alreadyApplied) {
      checkedSeedIdInIsolate = seedId;
      return false;
    }

    const mediaStore = createD1MediaStore(db);
    const mediaKeys = Object.keys(EMBEDDED_DEPLOY_SEED.media ?? {});

    for (const key of mediaKeys) {
      try {
        if (!SAFE_MEDIA_KEY_REGEX.test(key)) continue;
        const exists = await db
          .prepare('SELECT key FROM media_files WHERE key = ? LIMIT 1')
          .bind(key)
          .first<{ key: string }>();
        if (exists) continue;
        const embedded = getEmbeddedSeedMedia(key);
        if (embedded) {
          await mediaStore.put(key, embedded.bytes, embedded.mime);
        }
      } catch {
        // Best-effort media backfill
      }
    }

    const syncRes = await handleSyncAll(db, EMBEDDED_DEPLOY_SEED.bundle);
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
