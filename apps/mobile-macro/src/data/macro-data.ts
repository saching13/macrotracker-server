import type { Also, LocalWrite, SqliteStore, SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';

/*
 * The local data, for reading live. Reads are plain synchronous queries
 * (foods.ts, diary.ts, recipes.ts); each names the tables it uses, and reads
 * again when one of them changes, whether from an edit here or from sync.
 * Plain TypeScript, so its tests run on sql.js without React.
 */

export type LocalTable = SyncTable | 'reference_foods' | 'reference_stars' | 'prefs' | 'sync_state';

export interface MacroDataOptions {
  db: SyncDb;
  store: SqliteStore<SyncTable>;
  /**
   * Writes edits and starts a sync (the sync provider's `useLocalWrite`). It
   * must write before it first waits: what an edit read just before is then
   * still true. `also` changes phone-only tables in the same transaction.
   */
  write: (writes: LocalWrite<SyncTable>[], also?: Also) => Promise<void>;
  uuid: () => string;
  now?: () => Date;
}

export class MacroData {
  readonly db: SyncDb;
  readonly write: MacroDataOptions['write'];
  readonly uuid: () => string;
  readonly now: () => Date;
  /** Stops following the store. */
  readonly stop: () => void;
  private copying = false;
  private readonly versions = new Map<LocalTable, number>();
  private readonly listeners = new Set<() => void>();
  private readonly cache = new Map<string, { version: number; value: unknown }>();

  constructor(o: MacroDataOptions) {
    this.db = o.db;
    this.write = o.write;
    this.uuid = o.uuid;
    this.now = o.now ?? (() => new Date());
    this.stop = o.store.onChange((tables) => this.changed(tables));
  }

  /** Whether the bundled foods are being copied in: until then their names aren't known. */
  get loadingFoods(): boolean {
    return this.copying;
  }
  set loadingFoods(on: boolean) {
    if (on === this.copying) return;
    this.copying = on;
    this.changed(['reference_foods']);
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  /** Goes up whenever one of the tables changes. */
  version(tables: readonly LocalTable[]): number {
    return tables.reduce((sum, t) => sum + (this.versions.get(t) ?? 0), 0);
  }

  /** Says that tables changed; the synced ones say so themselves. */
  changed(tables: Iterable<LocalTable>): void {
    for (const t of tables) this.versions.set(t, (this.versions.get(t) ?? 0) + 1);
    for (const fn of [...this.listeners]) fn();
  }

  /** `compute`'s value, kept until one of the tables changes. */
  cached<R>(key: string, tables: readonly LocalTable[], compute: () => R): R {
    const version = this.version(tables);
    const hit = this.cache.get(key);
    if (hit?.version === version) return hit.value as R;
    const value = compute();
    this.cache.set(key, { version, value });
    return value;
  }
}
