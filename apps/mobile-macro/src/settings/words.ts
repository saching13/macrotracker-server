import { describeSync, type SyncStatusInfo } from '@macrotracker/mobile-core';
import { useEffect, useState } from 'react';
import { dayAndTime } from '../ui/format';

/** "1 change", "3 changes". */
export const changes = (n: number) => (n === 1 ? '1 change' : `${n} changes`);

/** "1 photo", "3 photos". */
const photoCount = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);

/** For a reset: "2 photos not uploaded yet"; nothing when there are none. Null: it can't be told. */
export function notUploaded(n: number | null): string | undefined {
  if (n === null) return 'any photos not uploaded yet, which couldn’t be counted';
  return n === 0 ? undefined : `${photoCount(n)} not uploaded yet`;
}

/** What another account would lose: "3 changes on this phone, 2 of them photos, haven’t synced and will be lost." */
export function wouldLose(all: number, photos: number): string {
  if (all === 0) return 'Everything on this phone has synced.';
  const some = photos > 0 && photos < all;
  const what = `${photos === all ? photoCount(all) : changes(all)} on this phone`;
  const of = some ? `, ${photos === 1 ? '1 of them a photo' : `${photos} of them photos`},` : '';
  return `${what}${of} ${all === 1 ? 'hasn’t' : 'haven’t'} synced and will be lost.`;
}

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
export const DATA = 'diary, foods, recipes and photos';
