import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { eq } from 'drizzle-orm';
import { device_kv } from './tables';

/** Where the upload queue is saved. */
export interface KeyValue {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
}

/** `device_kv` in an app's local database. */
export const deviceKv = (db: SyncDb): KeyValue => ({
  async get<T>(key: string) {
    const row = db.select().from(device_kv).where(eq(device_kv.key, key)).get();
    return row ? (row.value as T) : null;
  },
  async set(key, value) {
    db.insert(device_kv)
      .values({ key, value })
      .onConflictDoUpdate({ target: device_kv.key, set: { value } })
      .run();
  },
});
