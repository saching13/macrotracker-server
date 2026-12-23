import type { engine } from '@macrotracker/shared';
import { byMonth, fromHealth, trendChart } from '../../src/body/weights';
import { weightRow } from '../../test/plan-rows';

const day = (date: string, trendKg: number, scaleKg: number | null = null) =>
  ({ date, trendKg, scaleKg }) as engine.ReplayDay;
const replay = (...days: engine.ReplayDay[]) => ({ days }) as engine.EngineReplay;

describe('byMonth', () => {
  it('groups by month in the order given, with the year only when it isn’t this one', () => {
    const rows = [
      weightRow('2026-12-22', 80),
      weightRow('2026-12-22', 81, { id: 'second' }),
      weightRow('2026-12-01', 82),
      weightRow('2026-11-30', 83),
      weightRow('2025-12-31', 84),
    ];
    expect(byMonth(rows, '2026-12-22').map((s) => [s.key, s.title, s.data.map((r) => r.weight_kg)])).toEqual([
      ['2026-12', 'December', [80, 81, 82]],
      ['2026-11', 'November', [83]],
      ['2025-12', 'December 2025', [84]],
    ]);
    expect(byMonth(rows, '2027-01-01').map((s) => s.title)).toEqual([
      'December 2026',
      'November 2026',
      'December 2025',
    ]);
  });

  it('has no sections without weigh-ins', () => {
    expect(byMonth([], '2026-12-22')).toEqual([]);
  });
});

describe('trendChart', () => {
  it('is the 30 days that end today: the trend as a line, days with a weigh-in as dots', () => {
    const chart = trendChart(
      replay(day('2026-11-22', 82, 82), day('2026-11-23', 81.9, 81.5), day('2026-12-22', 80)),
      '2026-12-22',
    );
    expect(chart).toEqual({
      line: [
        { date: '2026-11-23', value: 81.9 },
        { date: '2026-12-22', value: 80 },
      ],
      dots: [{ date: '2026-11-23', value: 81.5 }],
    });
  });

  it('takes another length, and has nothing without a replay', () => {
    const r = replay(day('2026-12-20', 81), day('2026-12-21', 80.5), day('2026-12-22', 80));
    expect(trendChart(r, '2026-12-22', 2).line).toHaveLength(2);
    expect(trendChart(null, '2026-12-22')).toEqual({ line: [], dots: [] });
  });
});

it('knows a weigh-in read from Health from an imported file and from one sent there', () => {
  expect(fromHealth(weightRow('2026-12-22', 80, { source: 'import', health_uuid: 'A-1' }))).toBe(true);
  expect(fromHealth(weightRow('2026-12-22', 80, { source: 'import' }))).toBe(false);
  expect(fromHealth(weightRow('2026-12-22', 80, { health_uuid: 'mt:1' }))).toBe(false);
});
