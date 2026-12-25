import { Platform } from 'react-native';
import type * as Device from '../../src/health/device';

/* The phone's side of Health, with the native module replaced. */

const native = {
  state: jest.fn().mockResolvedValue('available'),
  ask: jest.fn().mockResolvedValue(null),
  weights: jest.fn(),
  saveWeight: jest.fn().mockResolvedValue(null),
  saveMeal: jest.fn().mockResolvedValue(null),
  remove: jest.fn().mockResolvedValue(null),
};
const mockLoad = jest.fn(() => native);
jest.mock('../../modules/health', () => ({ healthModule: () => mockLoad() }));

const mockConfig = { extra: {} };
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: mockConfig } }));

const { healthDevice } = jest.requireActual<typeof Device>('../../src/health/device');
const build = (extra: object) => void (mockConfig.extra = extra);
beforeEach(() => jest.clearAllMocks());

it('an iPhone build without Health never even loads the module', async () => {
  build({});
  expect(Platform.OS).toBe('ios');
  expect(await healthDevice.state()).toBe('none');
  await expect(healthDevice.ask({ readWeight: true, writeWeight: true, writeMeals: true })).rejects.toThrow();
  await expect(healthDevice.save({ kind: 'weight', key: 'k', at: '2026-12-20', kg: 80 })).rejects.toThrow();
  await expect(healthDevice.remove('meal', 'k')).rejects.toThrow();
  await expect(healthDevice.weights('2026-12-01', '2026-12-20')).rejects.toThrow();
  expect(mockLoad).not.toHaveBeenCalled();
});

it('with it, passes on times and numbers, and tells a refusal from a failure', async () => {
  build({ health: true });
  const at = '2026-12-20T08:00:00.000Z';
  expect(await healthDevice.state()).toBe('available');
  const meal = { kind: 'meal', key: 'a/b', at, meal: 'lunch', name: 'Oats' } as const;
  await healthDevice.save({ ...meal, kcal: 1, protein_g: 2, carb_g: 3, fat_g: 4 });
  expect(native.saveMeal).toHaveBeenCalledWith('a/b', Date.parse(at), {
    meal: 'lunch',
    name: 'Oats',
    kcal: 1,
    protein: 2,
    carbs: 3,
    fat: 4,
  });
  native.weights.mockResolvedValue([{ id: 'w', at: Date.parse(at), kg: 80, source: 's' }]);
  expect(await healthDevice.weights(at, at)).toEqual([{ id: 'w', at, kg: 80, source: 's' }]);
  native.remove.mockRejectedValueOnce(Object.assign(new Error(), { code: 'ERR_DENIED' }));
  await expect(healthDevice.remove('meal', 'k')).rejects.toMatchObject({ code: 'denied' });
  native.remove.mockRejectedValueOnce(new Error('x'));
  await expect(healthDevice.remove('meal', 'k')).rejects.toMatchObject({ code: 'failed' });
});
