import { addDays, insights, type Macros } from '@macrotracker/shared';
import { apple } from '@macrotracker/design-tokens';
import {
  averageRows,
  countDays,
  energyChart,
  shownWeeks,
  weekTitle,
  weightChart,
} from '../../src/insights/charts';
import { energyIn } from '../../src/ui/energy';
import { macroColors } from '../../src/ui/macro-colors';
import { weightIn } from '../../src/ui/weight';

const TODAY = '2026-12-22'; // a Tuesday
const kcal = energyIn('kcal', 'en-US');
const kg = weightIn('kg', 'en-US');
const food = (k: number): Macros => ({ kcal: k, protein_g: 150, carb_g: 200, fat_g: 60 });

/** `n` days up to today: food (null leaves a day out), a weigh-in each third day, a target of 2,000. */
function build(
  range: insights.Range,
  n: number,
  {
    eaten = () => 2100,
    target = 2000 as number | null,
  }: { eaten?: (i: number) => number | null; target?: number | null } = {},
) {
  const dates = Array.from({ length: n }, (_, i) => addDays(TODAY, i + 1 - n));
  return insights.build({
    range,
    today: TODAY,
    days: dates.map((date, i) => ({
      date,
      trendKg: 82 - i * 0.01,
      scaleKg: i % 3 === 0 ? 82.4 - i * 0.01 : null,
      expenditureKcal: 2500,
      expenditureSdKcal: 100,
      dataDriven: true,
    })) as unknown as Parameters<typeof insights.build>[0]['days'],
    intake: Object.fromEntries(dates.flatMap((d, i) => (eaten(i) === null ? [] : [[d, food(eaten(i)!)]]))),
    targets:
      target === null
        ? []
        : [
            {
              id: 't',
              effective_date: '2020-01-01',
              generated_at: '2020-01-01T00:00:00Z',
              weekday: null,
              ...food(target),
            } as unknown as Parameters<typeof insights.build>[0]['targets'][number],
          ],
  });
}

describe('Energy', () => {
  it('has a bar a day up to 120 days, and starts at the last finished one', () => {
    const c = energyChart(build('days90', 40, { eaten: (i) => (i === 38 ? null : 2100) }), TODAY, kcal);
    expect(c.weekly).toBe(false);
    expect(c.slots).toHaveLength(90);
    expect(c.slotText(89)).toBe('Tue, Dec 22');
    // Yesterday (38 of 40) has nothing logged.
    expect(c.initialSlot).toBe(87);
    expect(c.slotText(87)).toBe('Sun, Dec 20 · Within 10% of target');
    const [eaten, target, burned] = c.series;
    expect(eaten!.text(87)).toBe('2,100 kcal');
    expect(eaten!.text(88)).toBe('Not logged');
    expect(eaten!.text(89)).toBe('Not over yet');
    expect(burned!.text(0)).toBe('No estimate');
    expect(target!.text(0)).toBe('2,000 kcal');
  });

  it('has weekly averages beyond 120 days, over the logged days only', () => {
    // 1,000 kcal on Mondays to Wednesdays; the rest of the week isn't logged.
    const c = energyChart(
      build('year', 365, {
        eaten: (i) =>
          [1, 2, 3].includes(new Date(`${addDays(TODAY, i - 364)}T12:00Z`).getUTCDay()) ? 1000 : null,
      }),
      TODAY,
      kcal,
    );
    expect(c.weekly).toBe(true);
    expect(c.slots.length).toBeLessThanOrEqual(54);
    expect(c.slots.at(-1)).toBe('2026-12-21');
    expect(c.slotText(c.slots.length - 2)).toBe('Week of Mon, Dec 14, daily average');
    expect(c.series[0]!.text(c.slots.length - 2)).toBe('1,000 kcal');
  });

  it('exactly 120 days are still days', () => {
    expect(energyChart(build('all', 120), TODAY, kcal).weekly).toBe(false);
    expect(energyChart(build('all', 121), TODAY, kcal).weekly).toBe(true);
  });

  it('is drawn and read in kilojoules', () => {
    const c = energyChart(build('days30', 30), TODAY, energyIn('kj', 'en-US'));
    expect(c.series[0]!.text(3)).toBe('8,786 kJ');
    expect(c.series[0]!.values[3]).toBeCloseTo(8786, 0);
  });

  it('a target of 0 is a target, and no day is measured against it', () => {
    const c = energyChart(build('days30', 30, { target: 0 }), TODAY, kcal);
    expect(c.series[1]!.text(5)).toBe('0 kcal');
    expect(c.slotText(5)).toMatch(/^\w{3}, \w{3} \d+$/);
  });
});

describe('On Target', () => {
  it('counts the days by how close they came, today left out', () => {
    const data = build('days30', 30, { eaten: (i) => (i < 10 ? 2100 : i < 15 ? 2400 : i < 17 ? 900 : null) });
    expect(countDays(data)).toEqual({ all: 17, onTarget: 10, near: 5, off: 2 });
  });
});

describe('Weight', () => {
  it('has the trend each day and the weigh-ins', () => {
    const c = weightChart(build('days30', 10), TODAY, kg);
    const [trend, weighed] = c.series;
    expect(trend!.values.filter((v) => v !== null)).toHaveLength(10);
    expect(weighed!.values.filter((v) => v !== null)).toHaveLength(4);
    expect(trend!.text(29)).toBe('81.9 kg');
    expect(weighed!.text(28)).toBe('None');
    expect(trend!.text(0)).toBe('No trend');
  });

  it('is drawn and read in pounds', () => {
    const c = weightChart(build('days30', 10), TODAY, weightIn('lb', 'en-US'));
    expect(c.series[0]!.text(29)).toBe('180.6 lb');
    expect(c.series[0]!.values[29]).toBeCloseTo(180.6, 1);
  });
});

describe('Average Macros', () => {
  it('puts eaten beside target, each a share of the larger; grams on one scale', () => {
    const rows = averageRows(build('days30', 30), kcal);
    expect(rows.map((r) => [r.title, r.text])).toEqual([
      ['Calories', '2,100 kcal, target 2,000 kcal'],
      ['Protein', '150 g, target 150 g'],
      ['Carbs', '200 g, target 200 g'],
      ['Fat', '60 g, target 60 g'],
    ]);
    expect(rows[0]!.target).toBeCloseTo(2000 / 2100);
    expect(rows.map((r) => r.eaten)).toEqual([1, 0.75, 1, 0.3]);
  });

  it('without a target is only what was eaten', () => {
    const rows = averageRows(build('days30', 30, { target: null }), kcal);
    expect(rows[1]).toMatchObject({ text: '150 g', target: null });
  });

  it('has no rows without food', () => {
    expect(averageRows(build('days30', 30, { eaten: () => null }), kcal)).toEqual([]);
  });
});

describe('Weeks', () => {
  it.each([
    ['2026-12-21', 'Dec 21 – Dec 27'],
    ['2026-11-30', 'Nov 30 – Dec 6'],
    ['2025-12-22', 'Dec 22 – Dec 28, 2025'],
    ['2025-12-29', 'Dec 29, 2025 – Jan 4, 2026'],
  ])('%s is %s', (start, title) => expect(weekTitle(start, TODAY)).toBe(title));

  it('leaves out weeks from before there was anything', () => {
    const data = build('year', 14);
    expect(data.weeks.length).toBeGreaterThan(50);
    expect(shownWeeks(data).map((w) => w.start)).toEqual(['2026-12-21', '2026-12-14', '2026-12-07']);
  });
});

it('All over three years is ready in under 100 ms', () => {
  build('all', 200); // warm
  const started = performance.now();
  const data = build('all', 3 * 365);
  energyChart(data, TODAY, kcal);
  weightChart(data, TODAY, kg);
  countDays(data);
  averageRows(data, kcal);
  shownWeeks(data);
  expect(performance.now() - started).toBeLessThan(100);
  expect(data.days).toHaveLength(1095);
});

/* What's drawn stands out from the card by 3:1 at least. */
const channels = (c: string): number[] => {
  const rgba = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(c);
  if (rgba) return rgba.slice(1).map(Number);
  const hex = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join('') : c.slice(1);
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1);
};
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) =>
    v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (color: string, on: string) => {
  const under = channels(on);
  const [r, g, b, a] = channels(color) as [number, number, number, number];
  const seen = [r, g, b].map((v, i) => v * a + under[i]! * (1 - a));
  const [x, y] = [luminance(seen), luminance(under.slice(0, 3))].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
it.each(['light', 'dark'] as const)('the marks can be seen in %s', (scheme) => {
  const c = apple.colors[scheme];
  for (const color of [macroColors[scheme].calories.fill, c.label, c.secondaryLabel, c.tint]) {
    expect(contrast(color, c.secondaryGroupedBackground)).toBeGreaterThanOrEqual(3);
  }
});
