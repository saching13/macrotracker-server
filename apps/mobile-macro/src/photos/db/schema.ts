import type { FitnessRow } from '@macrotracker/shared';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/*
 * The photos' database, beside the diary's: progress photos belong to the
 * server's Fitness domain, and mobile-core's sync tables serve one domain per
 * database. It holds the photo rows, their sync, and the upload queue; the
 * images are files (packages/mobile-photos).
 *
 * As in ../../db/schema.ts: the row mirrors the server's column for column,
 * and drizzle-kit loads this file, so only type imports from
 * @macrotracker/shared. A change is a migration: `pnpm gen:migration:photos`.
 */

type Col<K extends keyof FitnessRow<'fit_progress_photos'>> = FitnessRow<'fit_progress_photos'>[K];

export const fit_progress_photos = sqliteTable(
  'fit_progress_photos',
  {
    id: text().primaryKey(),
    date: text().notNull(),
    pose: text().$type<Col<'pose'>>().notNull(),
    blob_sha256: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    content_type: text().$type<Col<'content_type'>>().notNull(),
    note: text(),
  },
  (t) => [index('fit_progress_photos_date_idx').on(t.date)],
);

export { sync_outbox, sync_rejected, sync_row_revs, sync_state } from '@macrotracker/mobile-core/sync-tables';
export { device_kv } from '@macrotracker/mobile-photos/tables';
