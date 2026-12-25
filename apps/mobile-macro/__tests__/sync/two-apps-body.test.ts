import type { WireRow } from '@macrotracker/mobile-core/sync';
import { FakeServer, type Fault } from '@macrotracker/mobile-core/test/fake-server';
import { rng } from '@macrotracker/mobile-core/test/rng';
import { ManualClock } from '@macrotracker/mobile-core/test/timers';
import { addDays, type body, MACRO_SYNC, syncRowSchemas, type SyncTable } from '@macrotracker/shared';
import {
  deleteMeasurement,
  metricsView,
  restoreMeasurement,
  saveMeasurements,
  setInsightsRange,
  setMetricPinned,
  setMetricVisible,
} from '../../src/data/body';
import { insightsView } from '../../src/data/insights';
import { localDate } from '../../src/time';
import { idOf, known, newApp, OldApp, whole } from '../../test/two-apps';

/*
 * One account's measurements in two apps, as two-apps.test.ts has its diary.
 * The old app replaces a day's rows of a metric with a new one, so two
 * offline phones leave two; both apps then have the same rows, this one shows
 * one a day, and saving that day here leaves one.
 */

const seen = { offline: 0, lostReplies: 0, twoOnADay: 0, undone: 0 };
const HOUR = 3_600_000;
const KEYS = ['waist', 'hips', 'body_fat'];

async function run(seed: number, steps: number) {
  const r = rng(seed);
  const clock = new ManualClock();
  const server = new FakeServer<SyncTable>({ now: clock.now, def: MACRO_SYNC });
  const mine = await newApp(server, clock, r);
  const old = new OldApp(server, () => clock.now() - 2500);
  const { data } = mine;
  const today = () => localDate(data.now());
  await mine.engine.sync();

  const offline = { mine: false, old: false };
  const fault = (who: 'mine' | 'old') => (): Fault => {
    if (offline[who]) {
      seen.offline++;
      return 'offline';
    }
    if (r.next() >= 0.06) return 'ok';
    seen.lostReplies++;
    return 'lost-reply';
  };
  mine.transport.fault = fault('mine');
  old.transport.fault = fault('old');

  const day = () => addDays(today(), -r.int(4));
  async function editMine() {
    const roll = r.next();
    if (roll < 0.6) {
      await saveMeasurements(data, day(), {
        [r.pick(KEYS)]: 20 + r.int(40) / 2,
        [r.pick(KEYS)]: r.next() < 0.2 ? null : 20 + r.int(40) / 2,
      });
    } else if (roll < 0.75) {
      const points = metricsView(data).series.waist!;
      if (points.length === 0) return;
      const deleted = await deleteMeasurement(data, r.pick(points).id!);
      if (r.next() < 0.5) {
        await restoreMeasurement(data, deleted);
        seen.undone++;
      }
    } else if (roll < 0.85) await setMetricVisible(data, r.pick(KEYS), r.next() < 0.6);
    else if (roll < 0.95) {
      const shown = metricsView(data).visible;
      if (shown.length > 0) await setMetricPinned(data, r.pick(shown), r.next() < 0.6);
    } else await setInsightsRange(data, r.pick(['days30', 'days90', 'all'] as const));
  }
  /** As its DAO does: the day's rows of the metric go, and one is made. */
  function editOld() {
    const [date, metric] = [day(), r.pick(KEYS)];
    if (r.next() < 0.1) {
      old.put('app_meta', { key: 'body_metrics_visible', value: JSON.stringify([r.pick(KEYS), 'chest']) });
      return;
    }
    for (const row of old.list('body_metric_entries')) {
      if (row.local_date === date && row.metric === metric)
        old.remove('body_metric_entries', row.id as string);
    }
    old.put('body_metric_entries', {
      id: r.uuid(),
      local_date: date,
      metric,
      value: 20 + r.int(40) / 2,
      source: 'manual',
      health_uuid: null,
      created_at: new Date(clock.now()).toISOString(),
    });
  }
  /** What the screens read: one value a day, whatever has arrived. */
  function look() {
    const { series } = metricsView(data);
    insightsView(data, today());
    for (const points of Object.values(series)) {
      expect(new Set(points.map((p) => p.date)).size).toBe(points.length);
    }
  }

  for (let step = 0; step < steps; step++) {
    clock.t += 1 + r.int(4 * HOUR);
    const roll = r.next();
    if (roll < 0.04) offline.mine = !offline.mine;
    else if (roll < 0.08) offline.old = !offline.old;
    else if (roll < 0.4) await editMine();
    else if (roll < 0.7) editOld();
    else if (roll < 0.85) await mine.engine.sync();
    else await old.sync();
    look();
  }

  mine.transport.fault = old.transport.fault = () => 'ok';
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      clock.t += 60_000;
      await mine.engine.sync();
      expect(await old.sync()).toBe(true);
    }
    expect(mine.engine.getSnapshot()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    const truth = server.snapshot() as Record<string, WireRow>;
    const here: Record<string, WireRow> = {};
    for (const table of MACRO_SYNC.tables) {
      for (const row of await mine.store.rows(table)) here[`${table}/${idOf(table, row)}`] = row;
    }
    expect(here).toEqual(whole(truth));
    expect(Object.fromEntries([...old.rows].map(([k, v]) => [k, v.row]))).toEqual(
      Object.fromEntries(
        Object.entries(truth).map(([k, row]) => [k, known(k.slice(0, k.indexOf('/')) as SyncTable, row)]),
      ),
    );
    look();
  };
  await settle();

  const rows = () => old.list('body_metric_entries') as body.BodyMetricRow[];
  for (const row of rows()) syncRowSchemas.body_metric_entries.strict().parse(row);
  const byDay = new Map<string, number>();
  for (const x of rows()) {
    const key = `${x.local_date} ${x.metric}`;
    byDay.set(key, (byDay.get(key) ?? 0) + 1);
  }
  const doubled = [...byDay].filter(([, count]) => count > 1).map(([key]) => key.split(' '));
  seen.twoOnADay += doubled.length;
  for (const [date, metric] of doubled) await saveMeasurements(data, date!, { [metric!]: 55 });
  await settle();
  for (const [date, metric] of doubled) {
    expect(rows().filter((x) => x.local_date === date && x.metric === metric)).toEqual([
      expect.objectContaining({ value: 55 }),
    ]);
  }
}

it.each([1, 2, 3, 4, 5, 6, 7, 8])('measurements end up the same in both apps (seed %i)', (seed) =>
  run(seed, 200),
);

it('went through offline edits, lost answers, undone deletions and two values on a day', () => {
  for (const [what, n] of Object.entries(seen)) expect([what, n > 0]).toEqual([what, true]);
});
