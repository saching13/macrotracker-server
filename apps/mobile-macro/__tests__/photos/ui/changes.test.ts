import { changeText, pictureLine, type Series, shownAs, spanOf } from '../../../src/photos/changes';
import { weightIn } from '../../../src/ui/weight';

/* What Changes and a shared picture say, without a screen. */

const series: Series = [
  { date: '2026-11-03', value: 86, id: 'a' },
  { date: '2026-11-25', value: 85, id: 'b' },
  { date: '2026-12-20', value: 84.5, id: 'c' },
];
const kg = weightIn('kg', 'en-US');
const cm = shownAs('circumference', kg, 'en-US');
const day = (date: string) => date.slice(5);
const said = (before: string, after: string, of = series) =>
  changeText(spanOf(of, { before, after }), cm, day);

describe('a change', () => {
  it('is between the latest values by each day', () => {
    expect(said('2026-11-24', '2026-12-22')).toEqual({
      value: '−1.5 cm',
      subtitle: 'From 86.0 cm (11-03) to 84.5 cm (12-20)',
    });
  });
  it('starts from the first value when there’s none by the first day', () => {
    expect(said('2026-10-01', '2026-12-22').subtitle).toBe('From 86.0 cm (11-03) to 84.5 cm (12-20)');
  });
  it('is none without two values, or any', () => {
    expect(said('2026-12-21', '2026-12-22')).toEqual({ subtitle: 'Nothing newer than 84.5 cm (12-20)' });
    expect(said('2026-10-01', '2026-10-02')).toEqual({ subtitle: 'No values yet' });
    expect(said('2026-10-01', '2026-12-22', [])).toEqual({ subtitle: 'No values yet' });
  });
});

it('values are in the person’s units, with the phone’s decimal mark', () => {
  const lb = weightIn('lb', 'de-DE');
  expect(shownAs('circumference', lb, 'de-DE').format(86.36)).toBe('34,0 in');
  expect(shownAs('mass', lb, 'de-DE').format(60)).toBe('132,3 lb');
  expect(shownAs('percent', kg, 'en-US').change(-1.52)).toBe('−1.5%');
  expect(shownAs('ratio', kg, 'en-US').change(0.012)).toBe('+0.01');
  // One that rounds to nothing has no sign.
  expect(cm.change(-0.01)).toBe('0.0 cm');
});

describe('a line in a shared picture', () => {
  const line = (before: string, after: string) => pictureLine('Waist', series, cm, { before, after });
  it('has the values’ days only when they aren’t the photos’', () => {
    expect(line('2026-11-25', '2026-12-20')).toBe('Waist −0.5 cm');
    expect(line('2026-11-25', '2026-12-22')).toBe('Waist −0.5 cm (Nov 25, 2026 to Dec 20, 2026)');
  });
  it('is left out when a photo’s day has no value, or no newer one', () => {
    expect(line('2026-10-01', '2026-12-22')).toBeNull();
    expect(line('2026-12-20', '2026-12-22')).toBeNull();
  });
});
