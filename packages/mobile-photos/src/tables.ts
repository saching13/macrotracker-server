import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/*
 * The table the upload queue is kept in, which an app's database must have
 * (Fitness's own schema has the same one). Only Drizzle here: drizzle-kit
 * loads this file in plain Node.
 */

/** Device-only state, by key (never synced). Values are JSON. */
export const device_kv = sqliteTable('device_kv', {
  key: text().primaryKey(),
  value: text({ mode: 'json' }).$type<unknown>().notNull(),
});
export type KvTable = typeof device_kv;
