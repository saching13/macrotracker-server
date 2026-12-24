import type { DiaryWeekDay } from '../../src/data/types';
import { lastSeven, weekBars } from '../../src/dashboard/week';
import { energyIn } from '../../src/ui/energy';

const day = (date: string, over: Partial<DiaryWeekDay> = {}): DiaryWeekDay => ({
  date,
  totals: { kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0 },
  targets: null,
  entries: 0,
  progress: null,
  partial: false,
  ...over,
});
const targets = {
  kcal: 2050,
  protein_g: 144,
  carb_g: 240,
  fat_g: 57,
  effective_date: '2026-12-01',
  weekday: null,
};
const eaten = { kcal: 1840, protein_g: 120.4, carb_g: 200, fat_g: 61 };

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 11, 24, 16, 20) }));

describe('weekBars', () => {
  const week = [day('2026-12-22', { totals: eaten, targets, entries: 3 }), day('2026-12-25', { targets })];

  it('has the day’s calories against its own target', () => {
    expect(weekBars(week, 'kcal', energyIn('kcal'))).toEqual([
      { key: '2026-12-22', label: 'Tue, Dec 22', value: 1840, target: 2050, text: '1,840 of 2,050 kcal' },
      { key: '2026-12-25', label: 'Fri, Dec 25', value: 0, target: 2050, text: '0 of 2,050 kcal' },
    ]);
  });

  it.each([
    ['protein_g', 120.4, 144, '120 of 144 g'],
    ['carb_g', 200, 240, '200 of 240 g'],
    ['fat_g', 61, 57, '61 of 57 g'],
  ] as const)('has %s in grams', (show, value, target, text) => {
    expect(weekBars(week, show, energyIn('kcal'))[0]).toMatchObject({ value, target, text });
  });

  it('says calories in kJ, and grams all the same', () => {
    expect(weekBars(week, 'kcal', energyIn('kj'))[0]!.text).toBe('7,699 of 8,577 kJ');
    expect(weekBars(week, 'fat_g', energyIn('kj'))[0]!.text).toBe('61 of 57 g');
  });

  it('has no line for a day without targets', () => {
    const [bar] = weekBars([day('2026-12-22', { totals: eaten, entries: 1 })], 'kcal', energyIn('kcal'));
    expect(bar).toEqual({ key: '2026-12-22', label: 'Tue, Dec 22', value: 1840, text: '1,840 kcal' });
  });
});

describe('lastSeven', () => {
  const none: ReadonlySet<string> = new Set();
  const dates = (today: string) => lastSeven(today, none, none).map((d) => d.date);

  it('ends today, over a month’s end', () => {
    expect(dates('2026-03-02')).toEqual([
      '2026-02-24',
      '2026-02-25',
      '2026-02-26',
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
  });

  it.each(['2026-03-10', '2026-04-07', '2026-10-27', '2026-11-03'])(
    'has seven different days across a clock change, to %s',
    (today) => {
      const days = dates(today);
      expect(new Set(days).size).toBe(7);
      expect(days.at(-1)).toBe(today);
      expect(Date.parse(today) - Date.parse(days[0]!)).toBe(6 * 86_400_000);
    },
  );

  it('marks each day for food and for a weigh-in', () => {
    const days = lastSeven('2026-12-24', new Set(['2026-12-24', '2026-12-17']), new Set(['2026-12-18']));
    expect(days[0]).toEqual({ date: '2026-12-18', food: false, weight: true });
    expect(days[6]).toEqual({ date: '2026-12-24', food: true, weight: false });
    expect(days.filter((d) => d.food)).toHaveLength(1);
  });
});
