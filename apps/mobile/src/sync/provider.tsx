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
import { useSession } from '../session';
import { SyncEngine, type SyncSnapshot } from './engine';
import { SqliteStore } from './sqlite-store';
import { apiTransport } from './transport';
import type { LocalWrite } from './types';

/*
 * Wires the sync engine into the app: one local database for the app's
 * lifetime, and an engine per signed-in session that syncs at start, when the
 * app comes to the foreground, a quiet moment after local edits, and on
 * "Sync now". Signing out stops the engine and keeps the local data (it's
 * tagged with its account; another account's sign-in replaces a fully synced
 * copy and refuses one with unsynced changes).
 */

let dbOnce: ReturnType<typeof openFitnessDb> | null = null;
const database = () => (dbOnce ??= openFitnessDb());

interface SyncContext {
  store: SqliteStore | null;
  engine: SyncEngine | null;
  /** The local database couldn't be opened (e.g. a development build without expo-sqlite). */
  dbError: string | null;
}

const Ctx = createContext<SyncContext>({ store: null, engine: null, dbError: null });

export function SyncProvider({ children }: { children: ReactNode }) {
  const { signedIn, api } = useSession();
  const [store, setStore] = useState<SqliteStore | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);

  useEffect(() => {
    let live = true;
    database().then(
      (db) => live && setStore(new SqliteStore(db, { uuid: randomUUID })),
      (e: unknown) => live && setDbError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!store || !signedIn || !api) return;
    const e = new SyncEngine({
      store,
      transport: apiTransport(api),
      onError: (err) => console.warn('sync:', err instanceof Error ? err.message : err),
    });
    setEngine(e);
    void e.refreshCounts().then(() => e.trigger('start'));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') e.trigger('foreground');
    });
    return () => {
      sub.remove();
      e.stop();
      setEngine(null);
    };
  }, [store, signedIn, api]);

  const value = useMemo(() => ({ store, engine, dbError }), [store, engine, dbError]);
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
} {
  const { engine, dbError } = useContext(Ctx);
  const snap = useSyncExternalStore(engine?.subscribe ?? noop, engine?.getSnapshot ?? (() => IDLE));
  const syncNow = useCallback(() => engine?.trigger('manual'), [engine]);
  return { ...snap, available: engine !== null, dbError, syncNow };
}

/**
 * Local edits: written to SQLite with their outbox entries in one
 * transaction, then synced after a quiet moment. Null until the database is open.
 */
export function useLocalWrite(): ((writes: LocalWrite[]) => Promise<void>) | null {
  const { store, engine } = useContext(Ctx);
  return useMemo(
    () =>
      store
        ? async (writes: LocalWrite[]) => {
            await store.write(writes);
            engine?.trigger('local-write');
          }
        : null,
    [store, engine],
  );
}
