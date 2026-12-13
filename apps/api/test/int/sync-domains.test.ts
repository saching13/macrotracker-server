import { randomUUID } from 'node:crypto';
import {
  defineSyncDomain,
  SYNC_SCHEMA,
  syncRowSchemas,
  type SyncPullResponse,
  type SyncPushResponse,
  type SyncStatus,
  type SyncTable,
} from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { beforeAll, describe, expect, it } from 'vitest';
import { syncRoutes } from '../../src/routes/sync.js';
import { syncDomain, SyncService } from '../../src/services/sync.js';
import * as s from '../../src/db/schema.js';
import { keyOf, sampleRow } from '../fixtures/sync-rows.js';
import { bearer, createUser, session, testApp } from './helpers.js';

/**
 * A second domain registered only here, to show domains are separate views
 * over one account rev. It borrows two macro tables because it can't have
 * tables of its own without a migration; a real domain owns its tables.
 */
const PROBE = syncDomain(
  defineSyncDomain({
    name: 'probe',
    tag: 'probe sync',
    idPrefix: 'Probe',
    schema: { min: 1, max: 1 },
    rows: {
      weight_entries: syncRowSchemas.weight_entries,
      body_metric_entries: syncRowSchemas.body_metric_entries,
    },
  }),
  { weight_entries: s.weightEntries, body_metric_entries: s.bodyMetricEntries },
);

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
  await app.register(syncRoutes, { prefix: '/probe/v1/sync', domain: PROBE });
});

async function device() {
  const u = await createUser();
  const headers = bearer((await session(app, u)).access_token);
  const call = (domain: string) => ({
    push: (table: string, row: Record<string, unknown>, schema: number, changeId = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: `/${domain}/v1/sync/push`,
        headers,
        payload: {
          schema_version: schema,
          client_now: new Date().toISOString(),
          changes: [
            {
              change_id: changeId,
              table,
              id: keyOf(table as SyncTable, row),
              op: 'insert',
              changed_at: new Date().toISOString(),
              row,
            },
          ],
        },
      }),
    bootstrap: (table: string, row: Record<string, unknown>, schema: number) =>
      app.inject({
        method: 'POST',
        url: `/${domain}/v1/sync/bootstrap`,
        headers,
        payload: { schema_version: schema, rows: [{ table, row }] },
      }),
    pull: async (since = 0) => {
      const res = await app.inject({ url: `/${domain}/v1/sync/pull?since=${since}`, headers });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<SyncPullResponse<string>>();
    },
    status: async () => {
      const res = await app.inject({ url: `/${domain}/v1/sync/status`, headers });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<SyncStatus>();
    },
  });
  return { user: u, macro: call('macro'), probe: call('probe') };
}

describe('sync domains', () => {
  it('see only their own tables, over one shared rev', async () => {
    const d = await device();
    const food = sampleRow('foods');
    const r1 = await d.macro.push('foods', food, SYNC_SCHEMA.max);
    expect(r1.statusCode, r1.body).toBe(200);

    // Only a macro table has rows: macro isn't empty, probe is.
    expect(await d.macro.status()).toMatchObject({ rev: 1, empty: false, schema: SYNC_SCHEMA });
    expect(await d.probe.status()).toMatchObject({ rev: 1, empty: true, schema: { min: 1, max: 1 } });
    // The cursor still moves to the account's rev, so status.rev == cursor means caught up.
    expect(await d.probe.pull()).toMatchObject({ changes: [], next: 1, has_more: false });

    // A probe write takes the account's next rev.
    const weight = sampleRow('weight_entries');
    const r2 = await d.probe.push('weight_entries', weight, 1);
    expect(r2.statusCode, r2.body).toBe(200);
    expect(r2.json<SyncPushResponse<string>>()).toMatchObject({
      rev: 2,
      results: [{ result: 'applied', rev: 2 }],
    });

    const probe = await d.probe.pull();
    expect(probe.changes.map((c) => [c.table, c.rev])).toEqual([['weight_entries', 2]]);
    expect(probe.next).toBe(2);
    expect((await d.probe.status()).empty).toBe(false);

    // Macro (which also syncs weight_entries) sees both, in rev order.
    const macro = await d.macro.pull();
    expect(macro.changes.map((c) => [c.table, c.rev])).toEqual([
      ['foods', 1],
      ['weight_entries', 2],
    ]);

    // Another macro-only write: the probe's pull after it skips the gap.
    await d.macro.push('foods', sampleRow('foods'), SYNC_SCHEMA.max);
    expect(await d.probe.pull(2)).toMatchObject({ changes: [], next: 3, has_more: false });
    expect((await d.probe.status()).rev).toBe(3);
  });

  it("refuses tables and schema versions that aren't the domain's", async () => {
    const d = await device();
    const food = sampleRow('foods');
    expect((await d.probe.push('foods', food, 1)).statusCode).toBe(400);
    expect((await d.probe.bootstrap('foods', food, 1)).statusCode).toBe(400);

    // Each domain checks its own SYNC_SCHEMA.
    const weight = sampleRow('weight_entries');
    const tooNew = await d.probe.push('weight_entries', weight, SYNC_SCHEMA.max);
    expect(tooNew.statusCode).toBe(409);
    expect(tooNew.json().error.code).toBe('server_update_required');
    const tooOld = await d.macro.push('weight_entries', weight, 1);
    expect(tooOld.statusCode).toBe(409);
    expect(tooOld.json().error.code).toBe('app_update_required');

    const boot = await d.probe.bootstrap('weight_entries', weight, 1);
    expect(boot.json()).toMatchObject({ inserted: 1, rejected: [], rev: 1 });
    expect((await d.probe.pull()).changes.map((c) => c.table)).toEqual(['weight_entries']);
  });

  it('keeps change receipts per domain', async () => {
    const d = await device();
    const changeId = randomUUID();
    const first = await d.macro.push(
      'weight_entries',
      sampleRow('weight_entries'),
      SYNC_SCHEMA.max,
      changeId,
    );
    expect(first.json<SyncPushResponse<string>>().results[0]).toMatchObject({
      result: 'applied',
      duplicate: false,
    });

    // The same change id in another domain is a different change, not a replay.
    const weight = sampleRow('weight_entries');
    const other = await d.probe.push('weight_entries', weight, 1, changeId);
    expect(other.json<SyncPushResponse<string>>().results[0]).toMatchObject({
      result: 'applied',
      duplicate: false,
      rev: 2,
    });
    expect((await d.probe.pull(1)).changes.map((c) => c.id)).toEqual([weight.id]);

    // Within a domain a replay is still a duplicate.
    const again = await d.probe.push('weight_entries', weight, 1, changeId);
    expect(again.json<SyncPushResponse<string>>().results[0]).toMatchObject({ duplicate: true, rev: 2 });
  });

  it('rejects server writes to tables outside the domain', async () => {
    const d = await device();
    const probe = new SyncService(app.deps.db, undefined, PROBE);
    const foods = sampleRow('foods');
    await expect(
      probe.write({ userId: d.user.id, deviceId: null }, [
        // Not a probe table; only possible by going around the types.
        { table: 'foods' as 'weight_entries', id: keyOf('foods', foods), op: 'insert', row: foods },
      ]),
    ).rejects.toMatchObject({ statusCode: 422, code: 'unknown_table' });
    expect((await d.macro.status()).rev).toBe(0);
  });
});
