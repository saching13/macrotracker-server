import { space } from '@macrotracker/design-tokens';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Card, Row } from '../ui';
import type { SyncSnapshot } from './engine';
import { useSyncStatus } from './provider';

/** Plain words for the engine's state. */
export function describeSync(s: SyncSnapshot, now = Date.now()): { status: string; detail: string | null } {
  switch (s.phase) {
    case 'syncing':
      return { status: 'Syncing…', detail: null };
    case 'offline':
      return { status: 'Offline', detail: retryIn(s.retryAt, now) ?? 'Changes are kept on this phone' };
    case 'blocked':
      return { status: 'Sync paused', detail: s.error?.message ?? null };
    case 'error': {
      const parts = [s.error?.message, retryIn(s.retryAt, now)].filter(Boolean);
      return { status: 'Couldn’t sync', detail: parts.length > 0 ? parts.join(' · ') : null };
    }
    default:
      return { status: s.lastSyncedAt ? 'Up to date' : 'Not synced yet', detail: null };
  }
}

function retryIn(at: number | null, now: number): string | null {
  if (at === null) return null;
  const s = Math.max(1, Math.round((at - now) / 1000));
  return s < 60 ? `Retrying in ${s} s` : `Retrying in ${Math.round(s / 60)} min`;
}

export function lastSynced(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** The current time, ticking every second while `active` (a retry countdown). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/**
 * The Profile tab's sync card: state, last sync, pending changes and "Sync
 * now"; and, when another account's unsynced changes block sync, a way to
 * forget them (two taps: the second confirms).
 */
export function SyncStatusCard() {
  return <SyncStatusView s={useSyncStatus()} />;
}

export type SyncStatusProps = ReturnType<typeof useSyncStatus>;

/** The card itself, for a given state (tests render it directly). */
export function SyncStatusView({ s }: { s: SyncStatusProps }) {
  const now = useNow(s.retryAt !== null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const mismatch = s.phase === 'blocked' && s.error?.code === 'account_mismatch';
  useEffect(() => {
    if (!mismatch) setConfirmReset(false);
  }, [mismatch]);
  if (s.dbError) {
    return (
      <Card>
        <Row label="Sync" detail="Unavailable" />
        <View style={{ paddingHorizontal: space.l, paddingBottom: space.m }}>
          <Body secondary>The local database couldn’t be opened: {s.dbError}</Body>
        </View>
      </Card>
    );
  }
  const { status, detail } = describeSync(s, now);
  return (
    <>
      <Card>
        <Row label="Status" detail={status} />
        <Row label="Last synced" detail={lastSynced(s.lastSyncedAt)} />
        <Row label="Waiting to send" detail={String(s.pending)} />
        {s.rejected > 0 ? <Row label="Refused by the server" detail={String(s.rejected)} /> : null}
        {detail ? (
          <View style={{ paddingHorizontal: space.l, paddingBottom: space.m }}>
            <Body secondary>{detail}</Body>
          </View>
        ) : null}
      </Card>
      <View style={{ marginTop: space.m }}>
        <Button
          title="Sync now"
          tone="tonal"
          disabled={!s.available || s.phase === 'syncing'}
          onPress={s.syncNow}
        />
      </View>
      {mismatch ? (
        <View style={{ marginTop: space.m }}>
          {confirmReset ? (
            <View style={{ paddingHorizontal: space.l, paddingBottom: space.s }}>
              <Body secondary>
                This deletes the fitness data on this phone, including {s.pending} unsynced{' '}
                {s.pending === 1 ? 'change' : 'changes'} (and any photos not yet uploaded) from the other
                account, then syncs this account.
              </Body>
            </View>
          ) : null}
          <Button
            title={confirmReset ? 'Delete and reset' : 'Reset this phone’s sync data'}
            tone="danger"
            disabled={resetting}
            onPress={() => {
              if (!confirmReset) {
                setConfirmReset(true);
                return;
              }
              setResetting(true);
              void s
                .resetLocal()
                .catch((e: unknown) => console.warn('sync reset:', e instanceof Error ? e.message : e))
                .finally(() => {
                  setResetting(false);
                  setConfirmReset(false);
                });
            }}
          />
          {confirmReset ? (
            <View style={{ marginTop: space.s }}>
              <Button title="Cancel" tone="tonal" onPress={() => setConfirmReset(false)} />
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  );
}
