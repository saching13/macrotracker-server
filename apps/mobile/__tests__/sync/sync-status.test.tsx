import type { SyncSnapshot } from '../../src/sync/engine';
import { describeSync } from '../../src/sync/sync-status';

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
});
