import { body } from '@macrotracker/shared';
import { metricIn } from '../../src/measurements/units';

const metric = (key: string) => body.metricByKey(key)!;
const waist = (unit: string, locale = 'en-US') => metricIn(metric('waist'), unit, locale);

it('lengths are cm, or inches for an account in pounds', () => {
  expect(waist('kg').format(84.37)).toBe('84.4 cm');
  expect(waist('lb').format(82.55)).toBe('32.5 in');
  expect(waist('lb').field(82.55)).toBe('32.5');
  expect(waist('lb').parse('32.5')).toEqual({ ok: true, value: 82.55 });
});

it('mass, percent and ratios have their own', () => {
  const lean = metricIn(metric('lean_mass'), 'lb', 'en-US');
  expect(lean.format(60)).toBe('132.3 lb');
  expect(lean.parse('132.2772')).toMatchObject({ ok: true, value: expect.closeTo(60, 6) });
  expect(metricIn(metric('body_fat'), 'lb', 'en-US').format(18.5)).toBe('18.5%');
  const ratio = metricIn(metric('waist_to_height'), 'lb', 'en-US');
  expect(ratio.format(0.456)).toBe('0.46');
  expect(ratio.change(-0.011)).toBe('−0.01');
});

it('a change has its sign, unless it rounds to nothing', () => {
  expect(waist('kg').change(0.5)).toBe('+0.5 cm');
  expect(waist('kg').change(-0.5)).toBe('−0.5 cm');
  expect(waist('kg').change(-0.04)).toBe('0.0 cm');
});

it('reads a decimal comma, and says what it can’t read', () => {
  expect(waist('kg').parse('84,5')).toEqual({ ok: true, value: 84.5 });
  expect(waist('kg', 'de-DE').format(84.5)).toBe('84,5 cm');
  expect(waist('kg').parse('abc')).toMatchObject({ ok: false });
});

it.each([
  ['waist', 'kg', 'Waist must be between 5 and 250 cm.'],
  ['waist', 'lb', 'Waist must be between 2 and 98.4 in.'],
  ['body_fat', 'lb', 'Body Fat must be between 2 and 70%.'],
  ['lean_mass', 'lb', 'Lean Mass must be between 33.1 and 440.9 lb.'],
])('%s in %s says its range, whose ends are both in it', (key, unit, text) => {
  const m = metric(key);
  const u = metricIn(m, unit, 'en-US');
  expect(u.rangeText).toBe(text);
  const { min, max } = body.METRIC_RANGE[m.kind];
  for (const end of text.match(/\d+(\.\d)?/g)!) {
    const read = u.parse(end);
    expect(read.ok && read.value >= min && read.value <= max).toBe(true);
  }
});
