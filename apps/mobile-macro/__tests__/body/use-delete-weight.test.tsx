import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo, Alert } from 'react-native';
import { useDeleteWeight } from '../../src/body/use-delete-weight';
import { weightRow } from '../../test/plan-rows';

/* Whose weigh-ins Undo writes to. What it looks like is in body.test.tsx. */

let mockUser: string | null;
const mockRestore = jest.fn((_: unknown) => Promise.resolve());
const mockActions = {
  deleteWeight: jest.fn((id: string): Promise<unknown> => Promise.resolve({ id })),
  restoreWeight: (e: unknown) => mockRestore(e),
};
jest.mock('../../src/data/provider', () => ({ useActions: () => mockActions }));
jest.mock('../../src/session', () => ({ useSession: () => ({ userId: mockUser }) }));

const row = weightRow('2026-12-22', 80);
beforeEach(() => {
  mockUser = 'a';
  mockRestore.mockClear();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

it('brings back everything deleted since the offer appeared, once', async () => {
  const { result } = await renderHook(() => useDeleteWeight());
  await act(async () => void (await result.current.remove(row)));
  expect(result.current.message).toBe('Weigh-in deleted');
  await act(async () => void (await result.current.remove(weightRow('2026-12-21', 81))));
  expect(result.current.message).toBe('2 weigh-ins deleted');
  await act(async () => void (await Promise.all([result.current.undo(), result.current.undo()])));
  expect(mockRestore).toHaveBeenCalledTimes(2);
  expect(result.current.message).toBeNull();
});

it('drops Undo when another account signs in, also for a delete that ends after it', async () => {
  const { result, rerender } = await renderHook(() => useDeleteWeight());
  await act(async () => void (await result.current.remove(row)));
  const late = result.current;
  mockUser = 'b';
  await rerender(undefined);
  expect(result.current.message).toBeNull();
  await act(async () => void (await late.remove(row)));
  expect(result.current.message).toBeNull();
  await act(() => result.current.undo());
  await act(() => late.undo());
  expect(mockRestore).not.toHaveBeenCalled();
});

it('says why a delete or an undo failed, and still offers Undo', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const { result } = await renderHook(() => useDeleteWeight());
  mockActions.deleteWeight.mockRejectedValueOnce(new Error('Disk full.'));
  await act(async () => expect(await result.current.remove(row)).toBe(false));
  expect(alert).toHaveBeenLastCalledWith('Couldn’t Delete', 'Disk full.');
  expect(result.current.message).toBeNull();
  await act(async () => void (await result.current.remove(row)));
  mockRestore.mockRejectedValueOnce(new Error('Disk full.'));
  await act(() => result.current.undo());
  expect(alert).toHaveBeenLastCalledWith('Couldn’t Undo', 'Disk full.');
  expect(result.current.message).toBe('Weigh-in deleted');
});
