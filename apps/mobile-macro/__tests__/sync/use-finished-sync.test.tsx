import { act, renderHook } from '@testing-library/react-native';
import { type Unfinished, useFinishedSync } from '../../src/sync/use-finished-sync';

/* Waiting for a sync to end, with the caller's own words for why it didn't. */

const mockSync = {
  phase: 'idle',
  lastSyncedAt: null as string | null,
  error: null as { message: string } | null,
  available: true,
  pending: 0,
  syncNow: jest.fn(),
};
jest.mock('../../src/sync/provider', () => ({ useSyncStatus: () => ({ ...mockSync }) }));
beforeEach(() => {
  Object.assign(mockSync, { phase: 'idle', lastSyncedAt: null, error: null, available: true, pending: 0 });
  mockSync.syncNow.mockReset().mockImplementation(() => void (mockSync.phase = 'syncing'));
});

const words = (why: Unfinished, detail: string | null) => new Error([why, detail].filter(Boolean).join(': '));
async function start() {
  const hook = await renderHook(() => useFinishedSync(words));
  let ended = 'waiting';
  await act(async () => {
    hook.result.current().then(
      () => (ended = 'synced'),
      (e: Error) => (ended = e.message),
    );
  });
  const become = async (to: Partial<typeof mockSync>) => {
    Object.assign(mockSync, to);
    await act(async () => void (await hook.rerender(undefined)));
    return ended;
  };
  return { hook, become, ended: () => ended };
}

it('waits for the end of a sync that started after it was asked', async () => {
  const { become } = await start();
  expect(mockSync.syncNow).toHaveBeenCalledTimes(1);
  expect(await become({})).toBe('waiting');
  expect(await become({ phase: 'idle', lastSyncedAt: '2020-01-01T00:00:00.000Z' })).toBe('waiting');
  expect(await become({ lastSyncedAt: new Date(Date.now() + 1).toISOString() })).toBe('synced');
});

it.each([
  ['offline', { phase: 'offline' }],
  ['offline', { available: false }],
  ['error: The server is full', { phase: 'error', error: { message: 'The server is full' } }],
])('ends with %s in the caller’s words', async (message, to) => {
  const { become } = await start();
  expect(await become(to)).toBe(message);
});

it('says so when it can’t start, or its screen was closed', async () => {
  mockSync.available = false;
  expect(await (await start()).become({})).toBe('not-ready');
  mockSync.available = true;
  const { hook, ended } = await start();
  await hook.unmount();
  expect(ended()).toBe('closed');
});

it('isn’t over while changes still wait: a large import is sent in several runs', async () => {
  const { become } = await start();
  const now = () => new Date(Date.now() + 1).toISOString();
  expect(await become({ phase: 'idle', lastSyncedAt: now(), pending: 5000 })).toBe('waiting');
  expect(await become({ phase: 'syncing' })).toBe('waiting');
  expect(await become({ phase: 'idle', lastSyncedAt: now(), pending: 0 })).toBe('synced');
});
