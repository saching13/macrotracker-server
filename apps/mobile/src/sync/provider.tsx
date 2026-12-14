import { randomUUID } from 'expo-crypto';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { openFitnessDb } from '../db/client';
import { photoUploadsHeld } from '../photos/uploads';
import { useSession } from '../session';
import { SyncEngine, type SyncSnapshot } from './engine';
import { SqliteStore, type SyncDb } from './sqlite-store';
import { apiTransport } from './transport';
import type { LocalWrite } from './types';

/*
 * Wires the sync engine into the app: one local database for the app's
 * lifetime, and an engine per signed-in session that syncs at start, when the
 * app comes to the foreground, a quiet moment after local edits, and on
 * "Sync now". Signing out stops the engine (aborting its requests) and keeps
 * the local data (it's tagged with its account, at the first write or sync
 * while signed in; another account's sign-in replaces a fully synced copy and
 * refuses one with unsynced changes, until "Reset this phone's sync data").
 * Each engine's transport uses its own session's client, which stops sending
 * a token once that session ends.
 */

let dbOnce: ReturnType<typeof openFitnessDb> | null = null;
const database = () => (dbOnce ??= openFitnessDb());

interface SyncContext {
  store: SqliteStore | null;
  /** The local database the store is on (device-only state lives there too). */
  db: SyncDb | null;
  engine: SyncEngine | null;
  /** The signed-in account, to tag local writes with. */
  accountId: string | null;
  /** The local database couldn't be opened (e.g. a development build without expo-sqlite). */
  dbError: string | null;
}

const Ctx = createContext<SyncContext>({
  store: null,
  db: null,
  engine: null,
  accountId: null,
  dbError: null,
});

export function SyncProvider({ children }: { children: ReactNode }) {
  const { signedIn, api, userId } = useSession();
  const [store, setStore] = useState<SqliteStore | null>(null);
  const [db, setDb] = useState<SyncDb | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);

  useEffect(() => {
    let live = true;
    database().then(
      (opened) => {
        if (!live) return;
        setDb(opened);
        setStore(new SqliteStore(opened, { uuid: randomUUID, held: photoUploadsHeld }));
      },
      (e: unknown) => live && setDbError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!store || !signedIn || !api) return;
    const onError = (err: unknown) => console.warn('sync:', err instanceof Error ? err.message : err);
    const e = new SyncEngine({ store, transport: apiTransport(api), accountId: userId, onError });
    setEngine(e);
    void e
      .refreshCounts()
      .catch(onError)
      .finally(() => e.trigger('start'));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') e.trigger('foreground');
    });
    return () => {
      sub.remove();
      e.stop();
      setEngine(null);
    };
  }, [store, signedIn, api, userId]);

  const accountId = signedIn ? userId : null;
  const value = useMemo(
    () => ({ store, db, engine, accountId, dbError }),
    [store, db, engine, accountId, dbError],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const IDLE: SyncSnapshot = {
  phase: 'idle',
  lastSyncedAt: null,
  pending: 0,
  rejected: 0,
  error: null,
  retryAt: null,
};
const noop = () => () => undefined;

/** The engine's state, for status displays (idle and empty before sign-in). */
export function useSyncStatus(): SyncSnapshot & {
  available: boolean;
  dbError: string | null;
  syncNow: () => void;
  /** Forgets this phone's fitness data and sync state, then syncs (the account_mismatch way out). */
  resetLocal: () => Promise<void>;
} {
  const { engine, store, dbError } = useContext(Ctx);
  const snap = useSyncExternalStore(engine?.subscribe ?? noop, engine?.getSnapshot ?? (() => IDLE));
  const syncNow = useCallback(() => engine?.trigger('manual'), [engine]);
  const resetLocal = useCallback(async () => {
    if (!store) return;
    await store.reset();
    await engine?.refreshCounts();
    engine?.trigger('manual');
  }, [store, engine]);
  return { ...snap, available: engine !== null, dbError, syncNow, resetLocal };
}

/**
 * Local edits: written to SQLite with their outbox entries in one
 * transaction, then synced after a quiet moment. Null until the database is open.
 */
export function useLocalWrite(): ((writes: LocalWrite[]) => Promise<void>) | null {
  const { store, engine, accountId } = useContext(Ctx);
  return useMemo(
    () =>
      store
        ? async (writes: LocalWrite[]) => {
            await store.write(writes, { accountId });
            engine?.trigger('local-write');
          }
        : null,
    [store, engine, accountId],
  );
}

/** The local store and database (null until open), for screens that read local data. */
export function useLocalData(): { store: SqliteStore | null; db: SyncDb | null } {
  const { store, db } = useContext(Ctx);
  return { store, db };
}
