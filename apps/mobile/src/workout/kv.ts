import { eq } from 'drizzle-orm';
import { device_kv } from '../db/schema';
import type { SyncDb } from '../sync/sqlite-store';

/** Device-only state in the local database (`device_kv`), never synced. */
export interface KeyValue {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export class DeviceKv implements KeyValue {
  constructor(private readonly db: SyncDb) {}

  async get<T>(key: string): Promise<T | null> {
    const row = this.db.select().from(device_kv).where(eq(device_kv.key, key)).get();
    return row ? (row.value as T) : null;
  }

  async set(key: string, value: unknown): Promise<void> {
    this.db
      .insert(device_kv)
      .values({ key, value })
      .onConflictDoUpdate({ target: device_kv.key, set: { value } })
      .run();
  }

  async delete(key: string): Promise<void> {
    this.db.delete(device_kv).where(eq(device_kv.key, key)).run();
  }
}

export const KV = {
  rest: 'workout.rest',
  stopwatch: 'workout.stopwatch',
  catalog: 'catalog',
  openFolders: 'routines.openFolders',
} as const;
