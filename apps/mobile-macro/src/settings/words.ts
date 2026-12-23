import { describeSync, type SyncStatusInfo } from '@macrotracker/mobile-core';
import { useEffect, useState } from 'react';
import { dayAndTime } from '../ui/format';

/** "1 change", "3 changes". */
export const changes = (n: number) => (n === 1 ? '1 change' : `${n} changes`);

const MINUTE = 60_000;

/** "just now", "2 minutes ago", "3 hours ago", then the date and time; null for never. */
export function syncedAgo(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  return dayAndTime(new Date(iso));
}

/** Whether the server answers, in a word or two. */
export function connection(s: SyncStatusInfo): string {
  if (s.dbError) return 'Unavailable';
  if (s.phase === 'idle') return s.lastSyncedAt ? 'Connected' : 'Not connected yet';
  return s.phase === 'offline' ? 'No connection' : describeSync(s).status;
}

/** For the account's row: "Synced 2 minutes ago", or what's in the way and what waits for it. */
export function syncLine(s: SyncStatusInfo, now: number): string {
  if (s.dbError) return 'Sync unavailable';
  const { status } = describeSync(s, now);
  if (s.phase === 'idle' && s.pending === 0) {
    const ago = syncedAgo(s.lastSyncedAt, now);
    return ago ? `Synced ${ago}` : status;
  }
  if (s.phase === 'syncing' || s.pending === 0) return status;
  return `${s.phase === 'idle' ? 'Waiting to sync' : status} · ${changes(s.pending)} not synced`;
}

/** The time, moving on often enough for "2 minutes ago", and at once when `since` changes. */
export function useNow(since: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), MINUTE / 2);
    return () => clearInterval(t);
  }, [since]);
  return now;
}

/** What a reset deletes. */
export const DATA = 'diary, foods and recipes';
