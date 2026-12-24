import { act, renderHook } from '@testing-library/react-native';
import { useWeightUnit, weightIn } from '../../src/ui/weight';

/* Weights as the account wants to see them: always stored in kg, shown and typed in kg or lb. */

let mockProfile: { unit_mass: string } | null | undefined;
jest.mock('../../src/data/hooks', () => ({ useProfile: () => mockProfile }));

const close = (value: number) => ({ ok: true, value: expect.closeTo(value, 9) as number });

describe('weightIn', () => {
  it('shows one decimal, with the unit or without', () => {
    expect(weightIn('kg').format(80)).toBe('80.0 kg');
    expect(weightIn('lb').format(80)).toBe('176.4 lb');
    expect(weightIn('lb').number(80)).toBe('176.4');
    expect(weightIn('kg', 'de-DE').format(72.46)).toBe('72,5 kg');
  });

  it('gives a change its sign, with a real minus, and none to one that rounds to 0', () => {
    expect(weightIn('kg').change(-0.4)).toBe('−0.4 kg');
    expect(weightIn('kg').change(0.4)).toBe('+0.4 kg');
    expect(weightIn('lb').change(-1)).toBe('−2.2 lb');
    expect(weightIn('kg').change(-0.04)).toBe('0.0 kg');
    expect(weightIn('kg').change(0)).toBe('0.0 kg');
  });

  it('gives a weekly rate as many decimals as it needs, two at most', () => {
    expect(weightIn('kg').perWeek(0.5)).toBe('0.5 kg a week');
    expect(weightIn('kg').perWeek(0.25)).toBe('0.25 kg a week');
    expect(weightIn('kg').perWeek(0.4444)).toBe('0.44 kg a week');
    expect(weightIn('lb').perWeek(0.5)).toBe('1.1 lb a week');
    expect(weightIn('kg', 'de-DE').perWeek(0.75)).toBe('0,75 kg a week');
  });

  it('reads what’s typed in the unit back as kg, with a decimal comma too', () => {
    expect(weightIn('kg').parse('72.5')).toEqual({ ok: true, value: 72.5 });
    expect(weightIn('kg', 'de-DE').parse('72,5')).toEqual({ ok: true, value: 72.5 });
    expect(weightIn('kg').parse('72,5')).toEqual({ ok: true, value: 72.5 });
    expect(weightIn('lb').parse('160.2')).toEqual(close(160.2 / 2.20462));
    for (const text of ['', ' ', '0', '-5', 'abc']) {
      expect(weightIn('lb').parse(text)).toEqual({ ok: false, reason: expect.any(String) });
    }
  });
});

it('useWeightUnit follows the profile, and is kg without one', async () => {
  mockProfile = undefined;
  const { result, rerender } = await renderHook(() => useWeightUnit());
  expect(result.current.unit).toBe('kg');
  const before = result.current;
  await act(async () => rerender({}));
  expect(result.current).toBe(before); // the same object, so it can be a dependency
  mockProfile = { unit_mass: 'lb' };
  await act(async () => rerender({}));
  expect(result.current.unit).toBe('lb');
  expect(result.current.format(80)).toBe('176.4 lb');
});
