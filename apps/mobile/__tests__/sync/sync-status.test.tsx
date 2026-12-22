import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import type { SyncSnapshot } from '../../src/sync/engine';
import { SyncSections, describeSync, type SyncStatusProps } from '../../src/sync/sync-status';

const base: SyncSnapshot = {
  phase: 'idle',
  lastSyncedAt: null,
  pending: 0,
  rejected: 0,
  error: null,
  retryAt: null,
};

describe('describeSync', () => {
  it('says what the engine is doing in plain words', () => {
    const now = 1_000_000;
    expect(describeSync(base, now)).toEqual({ status: 'Not synced yet', detail: null });
    expect(describeSync({ ...base, lastSyncedAt: '2026-12-01T08:00:00Z' }, now).status).toBe('Up to date');
    expect(describeSync({ ...base, phase: 'offline', retryAt: now + 4_000 }, now)).toEqual({
      status: 'Offline',
      detail: 'Retrying in 4 s',
    });
    expect(describeSync({ ...base, phase: 'offline', retryAt: now + 180_000 }, now).detail).toBe(
      'Retrying in 3 min',
    );
    expect(
      describeSync(
        { ...base, phase: 'blocked', error: { code: 'app_update_required', message: 'Update the app' } },
        now,
      ),
    ).toEqual({ status: 'Sync paused', detail: 'Update the app' });
  });

  it('an error shows its message and when it retries', () => {
    const now = 1_000_000;
    const error = { code: 'unavailable', message: 'Service unavailable' };
    expect(describeSync({ ...base, phase: 'error', error, retryAt: now + 8_000 }, now)).toEqual({
      status: 'Couldn’t sync',
      detail: 'Service unavailable · Retrying in 8 s',
    });
    expect(describeSync({ ...base, phase: 'error', error }, now).detail).toBe('Service unavailable');
  });
});

const props = (over: Partial<SyncStatusProps> = {}): SyncStatusProps => ({
  ...base,
  available: true,
  dbError: null,
  syncNow: jest.fn(),
  resetLocal: jest.fn(async () => undefined),
  ...over,
});

describe('SyncSections', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('counts the retry down while one is scheduled', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    await render(<SyncSections s={props({ phase: 'offline', retryAt: 1_000_000 + 5_000 })} />);
    expect(screen.getByText('Retrying in 5 s')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(2_000);
    });
    expect(screen.getByText('Retrying in 3 s')).toBeTruthy();
  });

  it('syncs now, unless it already is', async () => {
    const s = props({ rejected: 1 });
    await render(<SyncSections s={s} />);
    expect(screen.getByLabelText('Refused by the Server: 1')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sync Now' }));
    expect(s.syncNow).toHaveBeenCalledTimes(1);
    await screen.rerender(<SyncSections s={{ ...s, phase: 'syncing' }} />);
    expect(screen.getByRole('button', { name: 'Sync Now' })).toBeDisabled();
  });

  it('offers a confirmed reset when another account’s changes block sync', async () => {
    const s = props({
      phase: 'blocked',
      pending: 2,
      error: { code: 'account_mismatch', message: 'unsynced changes from another account' },
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, b) => b?.[0]?.onPress?.());
    await render(<SyncSections s={s} />);
    const reset = screen.getByRole('button', { name: 'Reset This Phone’s Sync Data' });
    await fireEvent.press(reset);
    expect(alert.mock.calls[0]![1]).toMatch(/including 2 unsynced changes/);
    expect(s.resetLocal).not.toHaveBeenCalled();
    alert.mockImplementation((_t, _m, b) => b?.[1]?.onPress?.());
    await fireEvent.press(reset);
    expect(s.resetLocal).toHaveBeenCalledTimes(1);
  });

  it('shows no reset otherwise', async () => {
    await render(
      <SyncSections s={props({ phase: 'blocked', error: { code: 'app_update_required', message: 'x' } })} />,
    );
    expect(screen.queryByRole('button', { name: 'Reset This Phone’s Sync Data' })).toBeNull();
  });

  it('says why when the local database couldn’t open', async () => {
    await render(<SyncSections s={props({ dbError: 'no such module', available: false })} />);
    expect(screen.getByText(/couldn’t be opened: no such module/)).toBeTruthy();
  });
});
