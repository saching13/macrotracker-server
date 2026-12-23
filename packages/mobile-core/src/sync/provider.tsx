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
import { useSession } from '../session';
import type { LocalDomain } from './domain';
import { SyncEngine, type SyncSnapshot } from './engine';
import { SqliteStore, type HeldWork, type SyncDb } from './sqlite-store';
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

interface SyncContext<T extends string> {
  store: SqliteStore<T> | null;
  /** The local database the store is on (device-only state lives there too). */
  db: SyncDb | null;
  engine: SyncEngine<T> | null;
  /** The signed-in account, to tag local writes with. */
  accountId: string | null;
  /** The local database couldn't be opened (e.g. a development build without expo-sqlite). */
  dbError: string | null;
}

/** The engine's state and what the user can do about it. */
export type SyncStatusInfo = SyncSnapshot & {
  available: boolean;
  dbError: string | null;
  syncNow: () => void;
  /** Forgets this phone's synced data and sync state, then syncs (the account_mismatch way out). */
  resetLocal: () => Promise<void>;
};

export interface CreateSyncOptions<T extends string> {
  /** Opens the app's local database, migrated. Called once, when the provider first mounts. */
  open: () => Promise<SyncDb>;
  domain: LocalDomain<T>;
  /** The app's unsynced work outside the synced tables, if it has any. */
  held?: HeldWork;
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

/** An app's sync provider and hooks, for its database and domain. Call it once, at module level. */
export function createSync<T extends string>({ open, domain, held }: CreateSyncOptions<T>) {
  let dbOnce: Promise<SyncDb> | null = null;
  const database = () => (dbOnce ??= open());

  const Ctx = createContext<SyncContext<T>>({
    store: null,
    db: null,
    engine: null,
    accountId: null,
    dbError: null,
  });

  function SyncProvider({ children }: { children: ReactNode }) {
    const { signedIn, api, userId } = useSession();
    const [store, setStore] = useState<SqliteStore<T> | null>(null);
    const [db, setDb] = useState<SyncDb | null>(null);
    const [dbError, setDbError] = useState<string | null>(null);
    const [engine, setEngine] = useState<SyncEngine<T> | null>(null);

    useEffect(() => {
      let live = true;
      database().then(
        (opened) => {
          if (!live) return;
          setDb(opened);
          setStore(new SqliteStore(opened, domain, { uuid: randomUUID, held }));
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
      const e = new SyncEngine({
        store,
        transport: apiTransport<T>(api, domain.def.name),
        accountId: userId,
        schemaVersion: domain.schemaVersion,
        onError,
      });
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

  /** The engine's state, for status displays (idle and empty before sign-in). */
  function useSyncStatus(): SyncStatusInfo {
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
  function useLocalWrite(): ((writes: LocalWrite<T>[]) => Promise<void>) | null {
    const { store, engine, accountId } = useContext(Ctx);
    return useMemo(
      () =>
        store
          ? async (writes: LocalWrite<T>[]) => {
              await store.write(writes, { accountId });
              engine?.trigger('local-write');
            }
          : null,
      [store, engine, accountId],
    );
  }

  /** The local store and database (null until open), for screens that read local data. */
  function useLocalData(): { store: SqliteStore<T> | null; db: SyncDb | null } {
    const { store, db } = useContext(Ctx);
    return { store, db };
  }

  return { SyncProvider, useSyncStatus, useLocalWrite, useLocalData };
}
