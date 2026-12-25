import type { SyncStatusInfo } from '@macrotracker/mobile-core';
import type { SqliteStore } from '@macrotracker/mobile-core/sync';
import {
  PhotosProvider as CoreProvider,
  type PhotoRow,
  type PhotoSource,
  type PhotoWrite,
  usePhotos,
  useUploads,
} from '@macrotracker/mobile-photos';
import { desc } from 'drizzle-orm';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  useSyncExternalStore,
} from 'react';
import { useSession } from '../session';
import { useLocalData, useSyncStatus } from '../sync/provider';
import { fit_progress_photos } from './db/schema';
import type { PhotoTable } from './domain';
import {
  clearPhotos,
  type HeldPhotos,
  heldPhotos,
  photosDb,
  photosOwner,
  photoStanding,
  unsyncedPhotos,
} from './stores';
import { PhotoSyncProvider, usePhotoStore, usePhotoSyncStatus, usePhotoWrite } from './sync';

/*
 * The photos for every screen, inside the diary's sync provider. Their sync,
 * uploads and rows are there only while the photos are the signed-in
 * account's (stores.ts): `Photos` below is mounted for that account and no
 * other, and when the photos are to be cleared, that waits until it's gone,
 * and with it whatever it had under way.
 */

/**
 * `loading`: being opened, or the diary isn't this account's yet.
 * `other-account`: they're another account's. `error`: they couldn't be opened.
 */
export type PhotoState = 'loading' | 'ready' | 'other-account' | 'error';

export interface PhotoSyncInfo extends HeldPhotos {
  /** False once the server said it doesn't store photos: they stay on this phone, and nothing is wrong. */
  served: boolean;
}

/** The photos' sync, as reported from inside its own provider. */
interface Running {
  store: SqliteStore<PhotoTable>;
  write: (writes: PhotoWrite[]) => Promise<void>;
  served: boolean;
  /** Changes when a sync began or ended. */
  tick: string;
  phase: SyncStatusInfo['phase'];
  lastSyncedAt: string | null;
  rejected: number;
  syncNow: () => void;
}

/** The sync of the photos' rows. `served`: the server has them, whether or not it stores images. */
export type PhotoSyncRun = Pick<Running, 'served' | 'phase' | 'lastSyncedAt' | 'rejected' | 'syncNow'>;

interface Value {
  run: PhotoSyncRun | null;
  state: PhotoState;
  rows: readonly PhotoRow[] | null;
  sync: PhotoSyncInfo;
  unsynced: number | null;
  syncNow: (() => void) | null;
}

const NONE: PhotoSyncInfo = { served: true, waiting: 0, failed: 0 };
const Ctx = createContext<Value>({
  run: null,
  state: 'loading',
  rows: null,
  sync: NONE,
  unsynced: 0,
  syncNow: null,
});

const warn = (e: unknown) => console.warn('photos:', e instanceof Error ? e.message : e);
const quiet = () => () => undefined;

export function PhotosProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const { userId } = session;
  const { store: diary } = useLocalData();
  // Whose the diary is changes with a write, or at the start of a sync: its status follows either.
  useSyncStatus();
  const [, lookAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => diary?.onChange(lookAgain), [diary]);

  const standing = diary && userId ? photoStanding(userId) : 'loading';
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (standing !== 'clear') return;
    // Drawn without the photos by now, so nothing of the account before writes to them any more.
    clearPhotos().then(
      () => {
        setStuck(false);
        lookAgain();
      },
      (e: unknown) => {
        warn(e);
        setStuck(true);
      },
    );
  }, [standing]);

  const [running, setRunning] = useState<Running | null>(null);
  const ready = standing === 'ready';
  const mine = ready ? running : null;
  const live = useMemo(() => (mine?.store ? liveRows(mine.store) : null), [mine?.store]);
  useEffect(() => () => live?.stop(), [live]);
  const rows = useSyncExternalStore(live?.subscribe ?? quiet, live?.get ?? (() => null));

  const source: PhotoSource = {
    db: live ? photosDb() : null,
    rows: () => live?.get() ?? null,
    list: rows,
    // As of this render: a photo being added when the account changes isn't the next one's.
    write: async (writes) => {
      if (!mine || !userId || photoStanding(userId) !== 'ready') {
        throw new Error('Your photos aren’t open yet. Try again in a moment.');
      }
      await mine.write(writes);
    },
    exists: async (id) => (live?.get() ?? []).some((r) => r.id === id),
    owner: async () => (userId && photoStanding(userId) === 'ready' ? photosOwner() : null),
    syncTick: mine?.tick,
    enabled: mine?.served ?? false,
  };

  const state: PhotoState = stuck ? 'error' : standing === 'clear' ? 'loading' : standing;
  return (
    <>
      {ready ? (
        <PhotoSyncProvider key={userId}>
          <Report to={setRunning} />
        </PhotoSyncProvider>
      ) : null}
      <CoreProvider source={source} session={session}>
        <Told state={state === 'ready' && !live ? 'loading' : state} rows={rows} running={mine}>
          {children}
        </Told>
      </CoreProvider>
    </>
  );
}

/** Says what the photos' sync is doing, for the provider outside it. */
function Report({ to }: { to: (running: Running | null) => void }) {
  const { store } = usePhotoStore();
  const write = usePhotoWrite();
  const { served, phase, pending, lastSyncedAt, rejected, syncNow }: SyncStatusInfo & { served: boolean } =
    usePhotoSyncStatus();
  const tick = `${phase}:${pending}:${lastSyncedAt}`;
  useEffect(() => {
    to(store && write ? { store, write, served, tick, phase, lastSyncedAt, rejected, syncNow } : null);
  }, [to, store, write, served, tick, phase, lastSyncedAt, rejected, syncNow]);
  useEffect(() => () => to(null), [to]);
  return null;
}

/** The rows as they are now, read once per change. */
function liveRows(store: SqliteStore<PhotoTable>) {
  let rows: readonly PhotoRow[] | null = null;
  const listeners = new Set<() => void>();
  const stop = store.onChange(() => {
    rows = null;
    for (const fn of [...listeners]) fn();
  });
  return {
    stop,
    get: (): readonly PhotoRow[] =>
      (rows ??= photosDb()
        .select()
        .from(fit_progress_photos)
        .orderBy(desc(fit_progress_photos.date), desc(fit_progress_photos.id))
        .all() as PhotoRow[]),
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

function Told({
  state,
  rows,
  running,
  children,
}: Pick<Value, 'state' | 'rows'> & { running: Running | null; children: ReactNode }) {
  const uploads = usePhotos()?.uploads;
  // The queue as saved is what counts (a change to it, or a sync, draws this again).
  const { paused } = useUploads();
  const counts = held();
  const { waiting, failed } = running ? counts : NONE;
  const served = (running?.served ?? true) && !paused;
  const syncRows = running?.syncNow;
  const syncNow = useCallback(() => {
    syncRows?.();
    // Also those that failed or wait to be tried again: the server may take them by now.
    void uploads?.retryAll().catch(warn);
  }, [syncRows, uploads]);
  const value = useMemo<Value>(
    () => ({ run: running, state, rows, sync: { served, waiting, failed }, unsynced: counts.all, syncNow }),
    [running, state, rows, served, waiting, failed, counts.all, syncNow],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function held(): HeldPhotos & { all: number | null } {
  try {
    return { ...heldPhotos(photosDb()), all: unsyncedPhotos() };
  } catch {
    // Not open: the state says so, and a reset that it can't tell.
    return { waiting: 0, failed: 0, all: null };
  }
}

/** Why there are no photos to show, when `usePhotoRows` is null. */
export const usePhotoState = (): PhotoState => useContext(Ctx).state;

/** The account's photos, newest day first. Null until they can be shown. */
export const usePhotoRows = (): readonly PhotoRow[] | null => useContext(Ctx).rows;

/** Whether the server stores photos, and how many it doesn't have yet. */
export const usePhotoSync = (): PhotoSyncInfo => useContext(Ctx).sync;

/** The sync of the photos' rows; null while there's none. */
export const usePhotoSyncRun = (): PhotoSyncRun | null => useContext(Ctx).run;

/** Photos on this phone that aren't on a server, whoever's they are: what a reset would lose. Null when that can't be told. */
export const useUnsyncedPhotos = (): number | null => useContext(Ctx).unsynced;

/** Sync Now: the diary and the photos. */
export function useSyncNow(): () => void {
  const { syncNow: diary } = useSyncStatus();
  const { syncNow: photos } = useContext(Ctx);
  return useCallback(() => {
    diary();
    photos?.();
  }, [diary, photos]);
}
