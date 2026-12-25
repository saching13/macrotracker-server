import { addDays, body, syncRowSchemas, type SyncRow } from '@macrotracker/shared';
import {
  deleteMeasurement,
  metricsView,
  restoreMeasurement,
  saveMeasurements,
  setInsightsRange,
  setMetricPinned,
  setMetricVisible,
} from '../../src/data/body';
import { insightsRange, insightsView } from '../../src/data/insights';
import { app_meta, body_metric_entries } from '../../src/db/schema';
import { testData } from '../../test/db';
import { markSynced, seedPlan, upsertAll } from '../../test/plan-rows';

/** Wednesday. */
const TODAY = '2026-12-23';
const NOON = new Date(2026, 11, 23, 12);
type Row = SyncRow<'body_metric_entries'>;
const metric = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  local_date: TODAY,
  metric: 'waist',
  value: 84.37,
  source: 'manual',
  health_uuid: null,
  created_at: `${TODAY}T07:00:00.000Z`,
  ...over,
});

let t: Awaited<ReturnType<typeof testData>>;
beforeEach(async () => {
  t = await testData(() => NOON);
  markSynced(t.data);
});
const rows = () => t.db.select().from(body_metric_entries).all();
const meta = () =>
  Object.fromEntries(
    t.db
      .select()
      .from(app_meta)
      .all()
      .map((m) => [m.key, m.value]),
  );
const seed = async (...r: Row[]) => {
  await t.data.write(upsertAll('body_metric_entries', r));
  t.writes.length = 0;
};

describe('saving a day’s measurements', () => {
  it('writes rows as the old app does, in one write', async () => {
    await saveMeasurements(t.data, TODAY, { waist: 84, body_fat: 18.5, hips: null });
    expect(t.writes).toHaveLength(1);
    expect(rows()).toHaveLength(2);
    for (const r of rows()) {
      expect(syncRowSchemas.body_metric_entries.strict().parse(r)).toEqual(r);
      expect(r).toEqual({
        id: expect.any(String),
        local_date: TODAY,
        metric: r.metric,
        value: r.metric === 'waist' ? 84 : 18.5,
        source: 'manual',
        health_uuid: null,
        created_at: NOON.toISOString(),
      });
    }
  });

  it('a second save of the same, at once or later, writes nothing', async () => {
    await Promise.all([1, 2].map(() => saveMeasurements(t.data, TODAY, { waist: 84 })));
    await saveMeasurements(t.data, TODAY, { waist: 84 });
    expect(t.writes).toHaveLength(1);
    expect(rows()).toHaveLength(1);
  });

  it('leaves alone what isn’t given or hasn’t changed, even out of range', async () => {
    await seed(metric('a', { value: 300 }), metric('b', { metric: 'hips', value: 99.123 }));
    const before = rows();
    await saveMeasurements(t.data, TODAY, { waist: 300 });
    expect(t.writes).toEqual([]);
    expect(rows()).toEqual(before);
  });

  it('changes the row that counts and removes the day’s others, in one write', async () => {
    await seed(
      metric('old', { value: 80, created_at: `${TODAY}T06:00:00.000Z` }),
      metric('new', { value: 82, source: 'health', health_uuid: 'h' }),
      metric('yesterday', { local_date: '2026-12-22' }),
    );
    await saveMeasurements(t.data, TODAY, { waist: 83 });
    expect(t.writes).toHaveLength(1);
    expect(rows().map((r) => [r.id, r.value, r.source, r.health_uuid])).toEqual([
      ['new', 83, 'manual', null],
      ['yesterday', 84.37, 'manual', null],
    ]);
  });

  it('null removes all of the day’s', async () => {
    await seed(metric('a'), metric('b'), metric('c', { metric: 'hips' }));
    await saveMeasurements(t.data, TODAY, { waist: null });
    expect(rows().map((r) => r.id)).toEqual(['c']);
    await saveMeasurements(t.data, TODAY, { waist: null });
    expect(t.writes).toHaveLength(1);
  });

  it.each([
    ['too little', TODAY, { waist: 4.9 }, 'Waist must be between 5 and 250 cm.'],
    ['too much', TODAY, { body_fat: 71 }, 'Body Fat must be between 2 and 70 %.'],
    ['no number', TODAY, { lean_mass: NaN }, 'Lean Mass must be between 15 and 200 kg.'],
    ['after today', '2026-12-24', { waist: 80 }, 'A measurement can’t be after today.'],
    ['no date', '2026-02-30', { waist: 80 }, 'Not a date: 2026-02-30'],
    ['a ratio', TODAY, { waist_to_hip: 0.9 }, 'This can’t be measured: waist_to_hip'],
    ['unknown', TODAY, { tail: 9 }, 'This can’t be measured: tail'],
  ])('refuses %s, and writes nothing else with it', async (_, date, values, message) => {
    await expect(saveMeasurements(t.data, date, { hips: 99, ...values })).rejects.toThrow(message);
    expect(t.writes).toEqual([]);
  });

  it('takes the limits themselves, and an earlier day', async () => {
    await saveMeasurements(t.data, '2020-02-29', { waist: 5, hips: 250 });
    expect(rows()).toHaveLength(2);
  });
});

it('deletes a day’s value with its older duplicates, and brings back exactly those', async () => {
  await seed(
    metric('old', { value: 80, created_at: `${TODAY}T06:00:00.000Z` }),
    metric('new', { source: 'mcp' }),
    metric('hips', { metric: 'hips' }),
    metric('yesterday', { local_date: '2026-12-22' }),
  );
  const before = rows();
  const deleted = await deleteMeasurement(t.data, 'new');
  expect(deleted.map((r) => r.id).sort()).toEqual(['new', 'old']);
  expect(rows().map((r) => r.id)).toEqual(['hips', 'yesterday']);
  expect(t.writes).toHaveLength(1);
  expect(await deleteMeasurement(t.data, 'new')).toEqual([]);
  expect(t.writes).toHaveLength(1);
  await restoreMeasurement(t.data, deleted);
  expect(t.writes).toHaveLength(2);
  const byId = (a: Row, b: Row) => a.id.localeCompare(b.id);
  expect(rows().sort(byId)).toEqual(before.sort(byId));
  await restoreMeasurement(t.data, []);
  expect(t.writes).toHaveLength(2);
});

describe('the measurements shown', () => {
  it('are the defaults until chosen, with each one’s values', async () => {
    await seed(metric('a'), metric('x', { metric: 'tail', value: 3 }));
    const view = metricsView(t.data);
    expect([view.visible, view.pinned]).toEqual([
      ['waist', 'body_fat'],
      ['body_fat', 'waist'],
    ]);
    expect(view.series.waist).toEqual([{ date: TODAY, value: 84.37, id: 'a' }]);
    expect(view.series.waist_to_height).toEqual([]);
    expect(metricsView(t.data)).toBe(view);
  });

  it('use the profile’s height, once there is one', async () => {
    await seed(metric('a', { value: 89 }));
    metricsView(t.data);
    await seedPlan(t.data, { today: TODAY });
    expect(metricsView(t.data).series.waist_to_height![0]!.value).toBe(0.5);
  });

  it('hiding one unpins it, in one write, and keeps what another version added', async () => {
    await t.data.write([
      {
        table: 'app_meta',
        op: 'upsert',
        row: { key: 'body_metrics_visible', value: '["waist","tail","hips"]' },
      },
      { table: 'app_meta', op: 'upsert', row: { key: 'body_metrics_pinned', value: '["tail","waist"]' } },
    ]);
    t.writes.length = 0;
    await setMetricVisible(t.data, 'waist', false);
    expect(t.writes).toHaveLength(1);
    expect(meta()).toEqual({ body_metrics_visible: '["tail","hips"]', body_metrics_pinned: '["tail"]' });
    await setMetricVisible(t.data, 'waist', true);
    expect(metricsView(t.data)).toMatchObject({ visible: ['waist', 'hips'], pinned: [] });
  });

  it('a second tap writes nothing', async () => {
    await setMetricVisible(t.data, 'hips', true);
    await setMetricVisible(t.data, 'hips', true);
    expect(await setMetricPinned(t.data, 'hips', true)).toBe(true);
    expect(await setMetricPinned(t.data, 'hips', true)).toBe(true);
    expect(t.writes).toHaveLength(2);
  });

  it('pins three at most, and only what’s shown', async () => {
    for (const key of ['hips', 'neck']) await setMetricVisible(t.data, key, true);
    expect(await setMetricPinned(t.data, 'hips', true)).toBe(true);
    const before = meta();
    expect(await setMetricPinned(t.data, 'neck', true)).toBe(false);
    expect(meta()).toEqual(before);
    expect(await setMetricPinned(t.data, 'waist', false)).toBe(true);
    expect(await setMetricPinned(t.data, 'neck', true)).toBe(true);
    expect(metricsView(t.data).pinned).toEqual(['body_fat', 'hips', 'neck']);
    await expect(setMetricPinned(t.data, 'chest', true)).rejects.toThrow('This measurement isn’t shown.');
    await expect(setMetricVisible(t.data, 'tail', true)).rejects.toThrow('tail');
  });

  it('wait for the first full sync: the account’s own choice may be on its way', async () => {
    const fresh = await testData(() => NOON);
    await expect(setMetricVisible(fresh.data, 'hips', true)).rejects.toThrow('still syncing');
    await expect(setMetricPinned(fresh.data, 'waist', false)).rejects.toThrow('still syncing');
    // Measuring adds to the account and replaces nothing.
    await saveMeasurements(fresh.data, TODAY, { waist: 80 });
  });

  it('unreadable settings are the defaults', async () => {
    await t.data.write([
      { table: 'app_meta', op: 'upsert', row: { key: 'body_metrics_visible', value: '{oops' } },
      { table: 'app_meta', op: 'upsert', row: { key: 'insights_range', value: 'decade' } },
    ]);
    expect(metricsView(t.data).visible).toEqual(['waist', 'body_fat']);
    expect(insightsRange(t.data)).toBe('days30');
  });
});

describe('Insights', () => {
  it('are null before the first full sync, and empty without anything', async () => {
    const fresh = await testData(() => NOON);
    await seedPlan(fresh.data, { today: TODAY, synced: false });
    expect(insightsView(fresh.data, TODAY)).toBeNull();
    expect(insightsView(t.data, TODAY)).toMatchObject({ isEmpty: true, days: [] });
  });

  it('come from the estimate, the diary and the targets, over the account’s range', async () => {
    await seedPlan(t.data, { today: TODAY });
    const view = insightsView(t.data, TODAY)!;
    expect(view.days).toHaveLength(30);
    expect(view.days.at(-1)).toMatchObject({ date: TODAY, intake: null, engine: { date: TODAY } });
    expect(view.days.at(-2)!.intake).toMatchObject({
      kcal: expect.any(Number),
      protein_g: expect.any(Number),
    });
    expect(view.days.at(-2)!.target!.kcal).toBeGreaterThan(1000);
    expect(insightsView(t.data, TODAY)).toBe(view);
    await setInsightsRange(t.data, 'days90');
    expect(meta().insights_range).toBe('days90');
    expect(insightsView(t.data, TODAY)!.days).toHaveLength(90);
    const n = t.writes.length;
    await setInsightsRange(t.data, 'days90');
    expect(t.writes).toHaveLength(n);
  });

  it('follow a change to the diary', async () => {
    await seedPlan(t.data, { today: TODAY });
    const before = insightsView(t.data, TODAY)!.avgIntake!.kcal;
    await t.data.write([{ table: 'log_entries', op: 'delete', id: `log-${addDays(TODAY, -1)}` }]);
    expect(insightsView(t.data, TODAY)!.avgIntake!.kcal).not.toBe(before);
  });
});

it('every measured metric can be saved', async () => {
  const keys = body.METRICS.filter((m) => m.kind !== 'ratio').map((m) => m.key);
  await saveMeasurements(t.data, TODAY, Object.fromEntries(keys.map((k) => [k, 20])));
  expect(rows()).toHaveLength(keys.length);
});
