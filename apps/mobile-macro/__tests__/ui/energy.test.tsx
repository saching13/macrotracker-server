import { act, renderHook } from '@testing-library/react-native';
import { energyIn, useEnergy } from '../../src/ui/energy';

/* Energy as the account wants to see it: always stored in kcal, shown and typed in kcal or kJ. */

let mockProfile: { unit_energy: string } | null | undefined;
jest.mock('../../src/data/hooks', () => ({ useProfile: () => mockProfile }));

describe('energyIn', () => {
  it('formats whole numbers, grouped, without the unit', () => {
    expect(energyIn('kcal').format(2150.4)).toBe('2,150');
    expect(energyIn('kj').format(2150)).toBe('8,996');
    expect(energyIn('kj').unit).toBe('kJ');
  });

  it('never shows a minus before 0', () => {
    expect(energyIn('kcal').format(-0.3)).toBe('0');
    expect(energyIn('kcal').format(-120)).toBe('-120');
  });

  it('groups as the phone does', () => {
    expect(energyIn('kcal', 'de-DE').format(2150)).toBe('2.150');
  });

  it('reads what’s typed in the unit back as kcal', () => {
    expect(energyIn('kcal').parse('250')).toEqual({ ok: true, value: 250 });
    expect(energyIn('kj').parse('418.4')).toEqual({ ok: true, value: expect.closeTo(100, 9) as number });
    expect(energyIn('kj', 'de-DE').parse('418,4')).toEqual({
      ok: true,
      value: expect.closeTo(100, 9) as number,
    });
    expect(energyIn('kcal', 'de-DE').parse('1,250')).toEqual({ ok: true, value: 1.25 });
    expect(energyIn('kcal').parse('1,250')).toEqual({ ok: true, value: 1250 });
  });

  it('takes 0 (black coffee), and refuses blanks and nonsense with a reason', () => {
    expect(energyIn('kj').parse(' 0 ')).toEqual({ ok: true, value: 0 });
    expect(energyIn('kcal').parse('0,0')).toEqual({ ok: true, value: 0 });
    for (const text of ['', ' ', '-5', 'abc', '1/0']) {
      expect(energyIn('kcal').parse(text)).toEqual({ ok: false, reason: expect.any(String) });
    }
  });
});

it('useEnergy follows the profile, and is kcal without one', async () => {
  mockProfile = undefined;
  const { result, rerender } = await renderHook(() => useEnergy());
  expect(result.current.unit).toBe('kcal');
  const before = result.current;
  await act(async () => rerender({}));
  expect(result.current).toBe(before); // the same object, so it can be a dependency
  mockProfile = { unit_energy: 'kj' };
  await act(async () => rerender({}));
  expect(result.current.unit).toBe('kJ');
  expect(result.current.format(100)).toBe('418');
});
