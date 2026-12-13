import { space } from '@macrotracker/design-tokens';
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
    case 'error':
      return { status: 'Couldn’t sync', detail: s.error?.message ?? retryIn(s.retryAt, now) };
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

/** The Profile tab's sync card: state, last sync, pending changes and "Sync now". */
export function SyncStatusCard() {
  const s = useSyncStatus();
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
  const { status, detail } = describeSync(s);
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
    </>
  );
}
