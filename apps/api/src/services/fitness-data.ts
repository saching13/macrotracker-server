import { FITNESS_SYNC_SCHEMA, FITNESS_TABLES, type FitnessExport } from '@macrotracker/shared';
import { asc } from 'drizzle-orm';
import { withContext, type Db } from '../db/client.js';
import { live } from './engine.js';
import { FITNESS_DOMAIN, wireRow, type SyncActor } from './sync.js';

/**
 * Fitness data for the web app and agents. Reads see live rows only; writes
 * (from F2) go through `SyncService.write` with FITNESS_DOMAIN, so the phones
 * pick them up on their next pull.
 */
export class FitnessDataService {
  constructor(
    private readonly db: Db,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Every live fitness row, by table, in wire form; one snapshot. */
  async export(actor: SyncActor): Promise<FitnessExport> {
    const tables = await withContext(
      this.db,
      { userId: actor.userId },
      async (tx) => {
        const out: Record<string, Record<string, unknown>[]> = {};
        for (const table of FITNESS_TABLES) {
          const sp = FITNESS_DOMAIN.specs.get(table)!;
          const rows = await tx
            .select()
            .from(sp.table)
            .where(live(sp.cols, actor.userId))
            .orderBy(asc(sp.cols.key));
          out[table] = rows.map((r) => wireRow(table, r as Record<string, unknown>, FITNESS_DOMAIN));
        }
        return out;
      },
      { isolationLevel: 'repeatable read' },
    );
    return {
      exported_at: this.clock().toISOString(),
      schema_version: FITNESS_SYNC_SCHEMA.max,
      tables: tables as FitnessExport['tables'],
    };
  }
}
