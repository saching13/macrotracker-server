import { ListRow, Section, confirm } from '@macrotracker/native-ui';
import { useEffect, useState } from 'react';
import type { SyncSnapshot } from './engine';
import type { SyncStatusInfo } from './provider';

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

export interface SyncSectionsProps {
  s: SyncStatusInfo;
  /** What a reset deletes, like "workout data". */
  data: string;
  /** Unsynced work outside the synced tables that a reset also deletes, like "any photos not yet uploaded". */
  alsoDeletes?: string;
}

/**
 * Account's sync rows: state, last sync, pending changes and Sync Now; and,
 * when another account's unsynced changes block sync, a way to forget them.
 */
export function SyncSections({ s, data, alsoDeletes }: SyncSectionsProps) {
  const now = useNow(s.retryAt !== null);
  if (s.dbError) {
    return (
      <Section title="Sync" footer={`The local database couldn’t be opened: ${s.dbError}`}>
        <ListRow title="Status" value="Unavailable" />
      </Section>
    );
  }
  const { status, detail } = describeSync(s, now);
  return (
    <>
      <Section title="Sync" footer={detail ?? undefined}>
        <ListRow title="Status" value={status} testID="settings-sync" />
        <ListRow title="Last Synced" value={lastSynced(s.lastSyncedAt)} />
        <ListRow title="Waiting to Send" value={String(s.pending)} />
        {s.rejected > 0 ? <ListRow title="Refused by the Server" value={String(s.rejected)} /> : null}
        <ListRow
          title="Sync Now"
          tone="tint"
          disabled={!s.available || s.phase === 'syncing'}
          onPress={s.syncNow}
        />
      </Section>
      <OtherAccountSection s={s} data={data} alsoDeletes={alsoDeletes} />
    </>
  );
}

/** When another account's unsynced changes block sync, a way to forget them; nothing otherwise. */
export function OtherAccountSection({ s, data, alsoDeletes }: SyncSectionsProps) {
  const [resetting, setResetting] = useState(false);
  if (s.phase !== 'blocked' || s.error?.code !== 'account_mismatch') return null;
  const changes = `${s.pending} unsynced ${s.pending === 1 ? 'change' : 'changes'}`;
  const lost = !alsoDeletes ? changes : s.pending === 0 ? alsoDeletes : `${changes} (and ${alsoDeletes})`;
  const reset = async () => {
    const ok = await confirm({
      title: 'Reset This Phone’s Sync Data?',
      message: `This deletes the ${data} on this phone, including ${lost} from the other account, then syncs this account.`,
      action: 'Delete and Reset',
      destructive: true,
    });
    if (!ok) return;
    setResetting(true);
    try {
      await s.resetLocal();
    } catch (e) {
      console.warn('sync reset:', e instanceof Error ? e.message : e);
    } finally {
      setResetting(false);
    }
  };
  return (
    <Section>
      <ListRow
        title="Reset This Phone’s Sync Data"
        tone="destructive"
        disabled={resetting}
        onPress={() => void reset()}
      />
    </Section>
  );
}
