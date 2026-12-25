import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, engine } from '@macrotracker/shared';
import type { MacroData } from '../../src/data/macro-data';
import { diaryDay } from '../../src/data/diary';
import { macroDomain } from '../../src/sync/domain';
import { widgetDay } from '../../src/widget/figures';
import { DAYS_AHEAD, widgetSnapshot } from '../../src/widget/snapshot';
import { testDb } from '../../test/db';
import { dataOver, intakeRow, seedPlan, upsertAll } from '../../test/plan-rows';

const today = '2026-12-25'; // a Friday
let data: MacroData;
beforeEach(async () => {
  const db = (await testDb()) as SyncDb;
  data = dataOver(db, new SqliteStore(db, macroDomain, { uuid: () => crypto.randomUUID() }));
});

it('has yesterday, for a phone flown west, today and the days ahead, each as the Diary shows it', async () => {
  // Weekends get more, in a collaborative program: the targets differ by day.
  await seedPlan(data, {
    today,
    program: {
      program_style: 'collaborative',
      day_plan: engine.encodeDayPlans(
        [0.94, 0.94, 0.94, 0.94, 0.94, 1.15, 1.15].map((calorieShare) => ({
          calorieShare,
          carbShare: 0.5,
          fixed: null,
        })),
      ),
    },
  });
  const { days } = widgetSnapshot(data, today)!;
  expect(Object.keys(days)).toEqual(Array.from({ length: DAYS_AHEAD + 2 }, (_, i) => addDays(today, i - 1)));
  for (const [date, shown] of Object.entries(days)) {
    expect(shown).toEqual(widgetDay(diaryDay(data, date), 'kcal'));
  }
  expect(days[today]!.percent).toBeGreaterThan(0);
  const tomorrow = days[addDays(today, 1)]!;
  expect(tomorrow).toMatchObject({ words: 'kcal left', percent: 0 });
  // Saturday, and Monday.
  expect(tomorrow.number).not.toBe(days[addDays(today, 3)]!.number);
});

it('has targets that begin later, and food already logged for a day ahead', async () => {
  const { targets } = await seedPlan(data, { today });
  await data.write([
    ...upsertAll(
      'targets',
      targets.map((t) => ({ ...t, id: `later-${t.id}`, effective_date: '2026-12-28', kcal: 1900 })),
    ),
    ...upsertAll('log_entries', [intakeRow('2026-12-29', 400)]),
  ]);
  const { days } = widgetSnapshot(data, today)!;
  expect(days['2026-12-27']!.number).not.toBe('1,900');
  expect(days['2026-12-28']!.number).toBe('1,900');
  expect(days['2026-12-29']!.detail).toBe('400 of 1,900');
});

it('is in the account’s unit', async () => {
  await seedPlan(data, { today, profile: { unit_energy: 'kj' } });
  expect(widgetSnapshot(data, today)!.days[today]!.words).toMatch(/^kJ /);
});

it('is nothing before the whole account is here', async () => {
  await seedPlan(data, { today, synced: false });
  expect(widgetSnapshot(data, today)).toBeNull();
});
