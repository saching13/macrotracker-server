import { addDays, type history, plan } from '@macrotracker/shared';
import { importHistory } from '../../src/data/actions';
import { diaryDay } from '../../src/data/diary';
import type { MacroData } from '../../src/data/macro-data';
import { planRows } from '../../src/data/plan';
import { log_entries, sync_outbox, weight_entries } from '../../src/db/schema';
import { testData } from '../../test/db';
import { intakeRow, markSynced, seedPlan, upsertAll, weightRow } from '../../test/plan-rows';

/* Importing another app's history: what a plan writes. Its numbers are made up. */

const NOON = new Date(2026, 11, 23, 12);
const day = (date: string, kcal = 2000): history.HistoryDay => ({
  date,
  kcal,
  protein_g: 120,
  carb_g: 210,
  fat_g: 70,
});
const planOf = (over: Partial<history.HistoryPlan> = {}): history.HistoryPlan => ({
  days: [],
  weights: [],
  skippedDays: 0,
  skippedWeights: 0,
  partial: [],
  leftOut: 0,
  ...over,
});
const noon = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12).toISOString();
};
async function synced() {
  const t = await testData(() => NOON);
  markSynced(t.data);
  const entries = () => t.db.select().from(log_entries).orderBy(log_entries.local_date).all();
  const weights = () => t.db.select().from(weight_entries).orderBy(weight_entries.local_date).all();
  return { ...t, entries, weights };
}
const partial = (data: MacroData) => [...planRows(data).partialDays].sort();

it('adds a quick add at noon for each day and the weigh-ins, all in one write', async () => {
  const t = await synced();
  const days = [day('2025-07-01', 1900), day('2025-12-31', 2100)];
  const weights = [{ date: '2025-07-02', kg: 80.5 }];
  expect(await importHistory(t.data, planOf({ days, weights }), 'Some App', [])).toEqual({
    days: 2,
    weights: 1,
  });
  expect(t.entries()).toEqual(
    days.map(({ date, ...macros }) => ({
      id: expect.any(String) as string,
      local_date: date,
      meal: 'lunch',
      food_id: null,
      recipe_id: null,
      quantity: 1,
      ...macros,
      health_uuid: null,
      created_at: noon(date),
      logged_time: '12:00',
      serving_label: 'Imported from Some App',
      serving_amount: null,
    })),
  );
  expect(t.weights()).toEqual([
    {
      id: expect.any(String) as string,
      local_date: '2025-07-02',
      weight_kg: 80.5,
      source: 'import',
      health_uuid: null,
      created_at: noon('2025-07-02'),
    },
  ]);
  expect(diaryDay(t.data, '2025-07-01').entries[0]!.name).toBe('Imported from Some App');
  expect(t.writes).toHaveLength(1);
  expect(t.db.select().from(sync_outbox).all()).toHaveLength(3);
});

it('leaves out the days chosen, beside those already left out', async () => {
  const t = await synced();
  await t.data.write(
    upsertAll('app_meta', [{ key: 'partial_days', value: plan.partialDaysText(new Set(['2026-12-01'])) }]),
  );
  const days = [day('2025-07-01', 300), day('2025-07-02', 400)];
  await importHistory(t.data, planOf({ days, partial: days.map((d) => d.date) }), 'Some App', ['2025-07-02']);
  expect(partial(t.data)).toEqual(['2025-07-02', '2026-12-01']);
});

it('skips a day that got food or a weigh-in since the plan was made, and doesn’t leave it out', async () => {
  const t = await synced();
  const p = planOf({
    days: [day('2025-07-01'), day('2025-07-02')],
    weights: [
      { date: '2025-07-01', kg: 80 },
      { date: '2025-07-02', kg: 81 },
    ],
  });
  await t.data.write([
    ...upsertAll('log_entries', [intakeRow('2025-07-01', 700)]),
    ...upsertAll('weight_entries', [weightRow('2025-07-02', 79)]),
  ]);
  expect(await importHistory(t.data, p, 'Some App', ['2025-07-01', '2025-07-02'])).toEqual({
    days: 1,
    weights: 1,
  });
  expect(t.entries().map((e) => [e.local_date, e.kcal])).toEqual([
    ['2025-07-01', 700],
    ['2025-07-02', 2000],
  ]);
  expect(t.weights().map((w) => [w.local_date, w.weight_kg])).toEqual([
    ['2025-07-01', 80],
    ['2025-07-02', 79],
  ]);
  expect(partial(t.data)).toEqual(['2025-07-02']);
});

it('twice at once, as from a double tap, adds everything once', async () => {
  const t = await synced();
  const p = planOf({ days: [day('2025-07-01')], weights: [{ date: '2025-07-01', kg: 80 }] });
  await Promise.all([importHistory(t.data, p, 'Some App', []), importHistory(t.data, p, 'Some App', [])]);
  expect([t.entries().length, t.weights().length]).toEqual([1, 1]);
  expect(t.writes).toHaveLength(1); // the second had nothing to write
});

it('writes all of it or nothing', async () => {
  const t = await synced();
  const p = planOf({ days: [day('2025-07-01')], weights: [{ date: '2025-07-01', kg: -1 }] });
  await expect(importHistory(t.data, p, 'Some App', [])).rejects.toThrow();
  expect([t.entries(), t.weights()]).toEqual([[], []]);
});

it('waits for the first full sync', async () => {
  const t = await testData(() => NOON);
  await expect(importHistory(t.data, planOf({ days: [day('2025-07-01')] }), 'Some App', [])).rejects.toThrow(
    'Your account is still syncing to this phone.',
  );
  expect(t.writes).toEqual([]);
});

it('says so when more days are left out than the account can hold', async () => {
  const t = await synced();
  const days = Array.from({ length: 700 }, (_, i) => day(addDays('2024-01-01', i), 300));
  await expect(
    importHistory(
      t.data,
      planOf({ days }),
      'Some App',
      days.map((d) => d.date),
    ),
  ).rejects.toThrow('That’s too many days to leave out. Choose fewer.');
  expect(t.entries()).toEqual([]);
});

it('adds three years in one transaction', async () => {
  const t = await testData(() => NOON);
  await seedPlan(t.data, { today: '2026-12-23' });
  t.writes.length = 0;
  const dates = Array.from({ length: 1096 }, (_, i) => addDays('2023-01-01', i));
  const p = planOf({
    days: dates.map((d, i) => day(d, 1800 + (i % 9) * 60)),
    weights: dates.map((date, i) => ({ date, kg: 85 - i * 0.005 })),
  });
  const transaction = jest.spyOn(t.db, 'transaction');
  const from = performance.now();
  await importHistory(t.data, p, 'Some App', []);
  // eslint-disable-next-line no-console -- how long it takes is worth seeing
  console.info(`three years of history: ${Math.round(performance.now() - from)} ms`);
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(t.db.select().from(log_entries).all()).toHaveLength(1096 + 30);
  expect(t.db.select().from(weight_entries).all()).toHaveLength(1096 + 30);
});
