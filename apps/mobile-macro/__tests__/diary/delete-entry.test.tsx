import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { DiaryEntry } from '../../src/data/types';
import { useDeleteEntry } from '../../src/diary/use-delete-entry';

/* Whose diary Undo writes to. What it looks like is in diary.test.tsx. */

let mockUser: string | null;
const mockRestore = jest.fn((_: unknown) => Promise.resolve());
const mockActions = {
  deleteEntry: (id: string) => Promise.resolve({ id }),
  restoreEntry: (e: unknown) => mockRestore(e),
};
jest.mock('../../src/data/provider', () => ({ useActions: () => mockActions }));
jest.mock('../../src/session', () => ({ useSession: () => ({ userId: mockUser }) }));

beforeEach(() => {
  mockUser = 'a';
  mockRestore.mockClear();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
});
const entry = { id: 'e1', name: 'Oats' } as DiaryEntry;

it('offers Undo while the account stays the same', async () => {
  const { result, rerender } = await renderHook(() => useDeleteEntry());
  await act(async () => void (await result.current.remove(entry)));
  await rerender(undefined);
  expect(result.current.message).toBe('Oats deleted');
  await act(() => result.current.undo());
  expect(mockRestore).toHaveBeenCalledTimes(1);
});

it('drops Undo when another account signs in, also for a delete that ends after it', async () => {
  const { result, rerender } = await renderHook(() => useDeleteEntry());
  await act(async () => void (await result.current.remove(entry)));
  const late = result.current.remove;
  mockUser = 'b';
  await rerender(undefined);
  expect(result.current.message).toBeNull();
  await act(async () => void (await late(entry)));
  expect(result.current.message).toBeNull();
  await act(() => result.current.undo());
  expect(mockRestore).not.toHaveBeenCalled();
});
