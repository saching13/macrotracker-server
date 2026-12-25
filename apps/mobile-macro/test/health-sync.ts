import type { LocalWrite, SqliteStore } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import { health_records } from '../src/db/schema';
import { changeChoices } from '../src/health/settings';
import { type HealthSync, syncHealth } from '../src/health/sync';
import { keyOf } from '../src/health/wanted';
import type { HealthChoices } from '../src/prefs/prefs';
import { testData } from './db';
import { healthDevice, phoneHealth } from './health-device';

/* A phone whose account is all here, with Health on, for the tests of what's sent and read. */

export const ME = '00000000-0000-4000-8000-0000000000a1';

/** As the end of a full sync leaves it. */
export async function synced(store: SqliteStore<SyncTable>, accountId = ME): Promise<void> {
  await store.setMeta({
    accountId,
    serverId: 's',
    bootstrapped: true,
    lastSyncedAt: '2026-12-01T00:00:00.000Z',
  });
}

/** Its clock is `at.now`, which stays until a test moves it. */
export async function healthPhone(choices: Partial<HealthChoices> = {}) {
  phoneHealth.reset();
  const at = { now: new Date(2026, 11, 20, 18, 0) };
  const t = await testData(() => at.now);
  await synced(t.store);
  const on = (change: Partial<HealthChoices> = {}, accountId = ME) =>
    changeChoices(t.data, accountId, { on: true, since: new Date(2026, 11, 10).toISOString(), ...change });
  on(choices);
  const sync = (more: Partial<HealthSync> = {}) =>
    syncHealth({ data: t.data, accountId: ME, device: healthDevice, goOn: () => true, ...more });
  const put = (table: SyncTable, row: object) =>
    t.data.write([{ table, op: 'upsert', row } as LocalWrite<SyncTable>]);
  const listed = (id: string) =>
    t.db.select().from(health_records).where(eq(health_records.row_id, id)).get()?.fingerprint;
  return { ...t, at, on, sync, put, listed };
}

export const mealOf = (id: string, accountId = ME) => phoneHealth.records.get(`meal ${keyOf(accountId, id)}`);
export const weightOf = (id: string, accountId = ME) =>
  phoneHealth.records.get(`weight ${keyOf(accountId, id)}`);
export type HealthPhone = Awaited<ReturnType<typeof healthPhone>>;
