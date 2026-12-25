import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { device_kv } from '@macrotracker/mobile-photos/tables';
import type { PhotoRow, PhotoSource, PhotoWrite } from '@macrotracker/mobile-photos';
import { drizzle } from 'drizzle-orm/sql-js';
import initSqlJs from 'sql.js';

/** A database with nothing but the table the upload queue needs. */
export async function kvDb(): Promise<SyncDb> {
  const sql = await initSqlJs();
  const raw = new sql.Database();
  raw.run('create table device_kv (key text primary key, value text not null)');
  return drizzle(raw, { schema: { device_kv } });
}

/** An app with photo rows in an array, for packages/mobile-photos' tests: no store, no sync, no settings. */
export class PlainPhotos {
  rows: PhotoRow[] | null = [];
  account: string | null = 'me';
  enabled = true;
  tick = 0;
  constructor(readonly db: SyncDb) {}

  source(): PhotoSource {
    return {
      db: this.db,
      rows: () => this.rows,
      list: this.rows,
      write: async (writes) => this.write(writes),
      exists: async (id) => (this.rows ?? []).some((r) => r.id === id),
      owner: async () => this.account,
      syncTick: this.tick,
      enabled: this.enabled,
    };
  }

  private write(writes: readonly PhotoWrite[]) {
    for (const w of writes) {
      const id = w.op === 'delete' ? w.id : String(w.row.id);
      this.rows = (this.rows ?? []).filter((r) => r.id !== id);
      if (w.op === 'upsert') this.rows.push(w.row as PhotoRow);
    }
  }
}

/** A photo's row; its image is only named. */
export const photoRow = (
  id: string,
  date: string,
  pose: PhotoRow['pose'] = 'front',
  blob_sha256 = id.charCodeAt(0).toString(16).padStart(64, '0'),
): PhotoRow => ({
  id,
  date,
  pose,
  blob_sha256,
  width: 1536,
  height: 2048,
  content_type: 'image/jpeg',
  note: null,
});
