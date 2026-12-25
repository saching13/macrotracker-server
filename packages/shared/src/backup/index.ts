import type { SyncTable } from '../sync/rows.js';

export type WireRow = Record<string, unknown>;

export interface Replacement {
  upserts: { table: SyncTable; row: WireRow }[];
  deletes: { table: SyncTable; id: string }[];
  unreadable: { table: string; count: number }[];
  indb: WireRow[];
  stars: string[];
  counts: Record<SyncTable, number>;
}
