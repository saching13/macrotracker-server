import { afterEach, describe, expect, it } from 'vitest';
import { addDays, type engine, insights, type Macros, type plan } from '../src/index.js';

const macros = (kcal: number): Macros => ({ kcal, protein_g: 100, carb_g: 200, fat_g: 60 });
const target = (
  id: string,
  date: string,
  kcal: number,
  more: Partial<plan.TargetRow> = {},
): plan.TargetRow => ({
  ...macros(kcal),
  id,
  effective_date: date,
  expenditure_estimate: 2500,
  generated_at: `${date}T08:00:00.000Z`,
  reason: 'check_in',
  weekday: null,
  ...more,
});
const trend = (date: string, trendKg: number): engine.ReplayDay => ({
  date,
  scaleKg: null,
  trendKg,
  trendSdKg: 0.5,
  expenditureKcal: 2500,
  expenditureSdKcal: 150,
  dataDriven: true,
});
const run = (a: Partial<Parameters<typeof insights.build>[0]>) =>
  insights.build({ range: 'days30', today: '2026-12-23', days: [], intake: {}, targets: [], ...a });
const on = (data: insights.InsightsData, date: string) => data.days.find((d) => d.date === date)!;

describe('adherence', () => {
  it.each([
    [2200, 'onTarget'],
    [1800, 'onTarget'],
    [2201, 'near'],
    [1799, 'near'],
    [2500, 'near'],
    [1500, 'near'],
    [2501, 'off'],
    [1499, 'off'],
  ] as const)('%d of 2,000 kcal is %s', (kcal, want) => {
    expect(insights.adherenceOf(kcal, 2000)).toBe(want);
  });

  it('a target of 0 has none, and nothing breaks', () => {
    const data = run({ intake: { '2026-12-22': macros(1900) }, targets: [target('a', '2026-12-01', 0)] });
    expect(on(data, '2026-12-22')).toMatchObject({ target: { kcal: 0 }, adherence: null });
    expect(data.avgTarget?.kcal).toBe(0);
  });
});

describe('days', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it.each(['America/New_York', 'Europe/London', 'Australia/Lord_Howe'])(
    'a year over daylight-saving changes has 365, each once, in %s',
    (tz) => {
      process.env.TZ = tz;
      const offset = (date: string) => new Date(`${date}T12:00:00`).getTimezoneOffset();
      expect(offset('2026-01-15')).not.toBe(offset('2026-07-15'));
      const { days } = run({ range: 'year', intake: { '2026-12-22': macros(1900) } });
      expect(days).toHaveLength(365);
      expect(days.map((d) => d.date)).toEqual(
        Array.from({ length: 365 }, (_, i) => addDays('2025-12-24', i)),
      );
    },
  );

  it('today’s intake is left out', () => {
    const intake = { '2026-12-22': macros(2000), '2026-12-23': macros(300) };
    const data = run({ intake, targets: [target('a', '2026-12-01', 2000)] });
    expect(on(data, '2026-12-23')).toMatchObject({ intake: null, adherence: null, target: { kcal: 2000 } });
    expect(data.avgIntake).toEqual(macros(2000));
    expect(data.weeks[0]).toMatchObject({ start: '2026-12-21', daysInRange: 2, loggedDays: 1 });
  });

  it('before the first weigh-in there is no trend', () => {
    const data = run({ days: [trend('2026-12-22', 80), trend('2026-12-23', 79.5)] });
    expect(on(data, '2026-12-21').engine).toBeNull();
    expect(data.trendChangeKg).toBe(-0.5);
    expect(data.isEmpty).toBe(false);
  });

  it('food logged only today is an empty range', () => {
    const data = run({ intake: { '2026-12-23': macros(300) } });
    expect(data.days).toHaveLength(30);
    expect(data.isEmpty).toBe(true);
  });
});

describe('targets', () => {
  it('written at the same time, the larger id counts, in any order', () => {
    const rows = [target('a', '2026-12-01', 1800), target('b', '2026-12-01', 1900)];
    for (const targets of [rows, [...rows].reverse()]) {
      expect(on(run({ targets, days: [trend('2026-12-23', 80)] }), '2026-12-10').target?.kcal).toBe(1900);
    }
  });

  it('the rows given are left in their order', () => {
    const targets = [target('b', '2026-12-10', 1900), target('a', '2026-12-01', 1800)];
    run({ targets, days: [trend('2026-12-23', 80)] });
    expect(targets.map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('are gone through once, not once a day', () => {
    let reads = 0;
    const targets = Array.from({ length: 1000 }, (_, i) => {
      const row = target(`t${i}`, addDays('2023-12-24', i), 2000);
      return Object.defineProperty(row, 'weekday', { get: () => (reads++, null) });
    });
    const data = run({ range: 'all', targets, days: [trend('2023-12-24', 80)] });
    expect(data.days).toHaveLength(1096);
    expect(reads).toBeLessThan(10_000);
  });
});

it.each([null, '', '30', 'toString', 'week'])('the range setting %j is 30 days', (raw) => {
  expect(insights.readRange(raw)).toBe('days30');
});
