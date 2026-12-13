import { randomUUID } from 'node:crypto';
import {
  defineSyncDomain,
  FITNESS_SYNC,
  FITNESS_TABLES,
  MACRO_SYNC,
  SYNC_TABLES,
  syncRowSchemas,
} from '@macrotracker/shared';
import { describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import {
  disjoint,
  FITNESS_DOMAIN,
  MACRO_DOMAIN,
  Rejection,
  SYNC_DOMAINS,
  syncDomain,
  validateRow,
} from '../../src/services/sync.js';
import { sampleRow } from '../fixtures/sync-rows.js';

const probeDef = defineSyncDomain({
  name: 'probe',
  tag: 'probe sync',
  idPrefix: 'UnitProbe',
  schema: { min: 1, max: 1 },
  rows: { weight_entries: syncRowSchemas.weight_entries },
});
const PROBE = syncDomain(probeDef, { weight_entries: s.weightEntries });

describe('sync domain registry', () => {
  it('serves macro and fitness, each with exactly its app’s synced tables', () => {
    expect(SYNC_DOMAINS.map((d) => d.def.name)).toEqual(['macro', 'fitness']);
    expect(MACRO_DOMAIN.def).toBe(MACRO_SYNC);
    expect([...MACRO_DOMAIN.specs.keys()]).toEqual(SYNC_TABLES);
    expect(FITNESS_DOMAIN.def).toBe(FITNESS_SYNC);
    expect([...FITNESS_DOMAIN.specs.keys()]).toEqual(FITNESS_TABLES);
  });

  it('refuses domains that repeat a name or share a table', () => {
    expect(() => disjoint([MACRO_DOMAIN, PROBE])).toThrow(/weight_entries is in both macro and probe/);
    expect(() => disjoint([PROBE, PROBE])).toThrow(/registered twice/);
    expect(disjoint([MACRO_DOMAIN])).toEqual([MACRO_DOMAIN]);
  });

  it('validates rows only for the domain’s tables', () => {
    expect(validateRow('weight_entries', sampleRow('weight_entries'), PROBE).values).toHaveProperty(
      'weightKg',
    );
    expect(() => validateRow('foods' as 'weight_entries', sampleRow('foods'), PROBE)).toThrow(Rejection);
    try {
      validateRow('foods' as 'weight_entries', sampleRow('foods'), PROBE);
    } catch (err) {
      expect((err as Rejection).code).toBe('unknown_table');
    }
  });

  it('builds wire schemas that name only the domain’s tables', () => {
    const change = (table: string) => ({
      change_id: randomUUID(),
      table,
      id: 'x',
      op: 'delete',
      changed_at: new Date().toISOString(),
    });
    const body = (table: string) => ({
      schema_version: 1,
      client_now: new Date().toISOString(),
      changes: [change(table)],
    });
    expect(probeDef.wire.pushBody.safeParse(body('weight_entries')).success).toBe(true);
    expect(probeDef.wire.pushBody.safeParse(body('foods')).success).toBe(false);
    expect(MACRO_SYNC.wire.pushBody.safeParse(body('foods')).success).toBe(true);
  });
});
