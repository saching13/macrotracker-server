import type * as Format from '../../src/ui/format';
import {
  amountText,
  dateLabel,
  dayAndTime,
  fieldText,
  formatDay,
  formatGrams,
  formatTime,
  fullDate,
  MACROS,
  nutrientText,
  servingWithSize,
  timeLabel,
  weekdayName,
} from '../../src/ui/format';

jest.mock('../../src/data/hooks', () => ({}));
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** The module as it loads on a phone set to this language. */
function phoneSetTo(locale: string): typeof Format {
  const { NumberFormat, DateTimeFormat } = Intl;
  jest
    .spyOn(Intl, 'NumberFormat')
    .mockImplementation(((_: string, o?: Intl.NumberFormatOptions) => new NumberFormat(locale, o)) as never);
  jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(
      ((_: string, o?: Intl.DateTimeFormatOptions) => new DateTimeFormat(locale, o)) as never,
    );
  let format!: typeof Format;
  jest.isolateModules(() => {
    format = jest.requireActual<typeof Format>('../../src/ui/format');
  });
  return format;
}

it('an amount to read is short, but a small one is never 0', () => {
  expect([0, 200, 7.85, 0.0625, 0.00004, 0.0000123, 1234.56].map(amountText)).toEqual([
    '0',
    '200',
    '7.85',
    '0.0625',
    '0.00004',
    '0.00001',
    '1234.6',
  ]);
});

it('a field starts closer to what’s stored', () => {
  expect([0, 7.8534, 1 / 3, 0.00004].map(fieldText)).toEqual(['0', '7.853', '0.3333', '0.00004']);
});

it('a nutrient reads the same everywhere, and a small one is never 0', () => {
  expect([1234.5, 12.4, 7.85, 0.123, 0.0004, 0].map((v) => nutrientText(v, 'mg'))).toEqual([
    '1,235 mg',
    '12 mg',
    '7.9 mg',
    '0.12 mg',
    '0.0004 mg',
    '0 mg',
  ]);
  expect([123.45, 7.85, 0.03, 0.004, 0].map(formatGrams)).toEqual([
    '123.5 g',
    '7.9 g',
    '0.03 g',
    '0.004 g',
    '0 g',
  ]);
});

it('a day says its year when it isn’t this one, whoever asks', () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 9) });
  expect(formatDay('2026-11-30')).toBe('Mon, Nov 30');
  expect(formatDay('2025-12-22')).toBe('Mon, Dec 22, 2025');
  expect(dateLabel('2025-12-22', '2026-12-22')).toBe('Mon, Dec 22, 2025');
  expect(fullDate('2026-12-05')).toBe('Dec 5, 2026');
  expect([1, 7].map(weekdayName)).toEqual(['Monday', 'Sunday']);
  expect(dayAndTime(new Date(2026, 11, 21, 15, 5))).toBe('Dec 21, 3:05 PM');
});

it('on a German phone: English words, its decimal comma and its 24-hour clock', () => {
  const f = phoneSetTo('de-DE');
  expect(f.amountText(1.5)).toBe('1,5');
  expect(f.fieldText(1.234)).toBe('1,234');
  expect(f.nutrientText(1234.5, 'mg')).toBe('1.235 mg');
  expect(f.decimalSeparator).toBe(',');
  expect(f.dateLabel('2026-12-22', '2026-12-22')).toBe('Tue, Dec 22');
  expect(f.fullDate('2026-12-05')).toBe('Dec 5, 2026');
  expect(f.formatTime('08:05')).toBe('08:05');
  expect(f.hourLabel(7)).toBe('07:00');
  expect(f.diaryHoursText({ from: 7, to: 22 })).toBe('07:00 – 22:00');
});

it('has one way to write a time, and one list of macros', () => {
  expect(formatTime('08:05')).toBe('8:05 AM');
  expect(timeLabel('20:05')).toBe('8:05 PM');
  expect(MACROS.map((m) => m.title)).toEqual(['Protein', 'Carbs', 'Fat']);
});

it('a named serving in a list has its size, a unit doesn’t', () => {
  const pack = { label: 'package', base_amount: 1000, named: true };
  expect(servingWithSize(1, pack, 'g')).toBe('1 package (1000 g)');
  expect(servingWithSize(2, { label: 'cup', base_amount: 80, named: true }, 'g')).toBe('2 cup (160 g)');
  expect(servingWithSize(3, { label: 'oz', base_amount: 28.35, named: false }, 'g')).toBe('3 oz');
  expect(servingWithSize(1, { label: 'serving', base_amount: 1, named: true }, 'serving')).toBe('1 serving');
});
