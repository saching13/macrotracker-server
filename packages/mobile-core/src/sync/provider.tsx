import type { ApiClient } from '@macrotracker/api-client';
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
import { type NextSession, useSession } from '../session';
import type { LocalDomain } from './domain';
import { SyncEngine, checkSchema, type SyncSnapshot } from './engine';
import { SqliteStore, type Also, type HeldWork, type SyncDb } from './sqlite-store';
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

/** The account a new sign-in leads to, beside what's on the phone. */
export interface FoundAccount {
  accountId: string;
  serverId: string;
  /** What's on the phone is this account's on this server: it stays. */
  same: boolean;
  /** Changes on the phone that haven't synced: lost if another account replaces them. */
  unsynced: number;
}

/** Changing servers: open a session with `useSession().openSession`, `look`, ask if it isn't the same, `adopt`. */
export interface ServerChange {
  /** Changes nothing. Rejects (SyncHttpError, SyncNetworkError) when the new server can't sync with this app. */
  look: (next: NextSession) => Promise<FoundAccount>;
  /**
   * Makes `next` the app's session: the same account keeps the phone's data
   * and unsynced changes, another one replaces them. If it rejects, the
   * session, the server and the data are as they were.
   */
  adopt: (next: NextSession, found: FoundAccount) => Promise<void>;
}

interface SyncContext<T extends string> {
  store: SqliteStore<T> | null;
  /** The local database the store is on (device-only state lives there too). */
  db: SyncDb | null;
  engine: SyncEngine<T> | null;
  /** The signed-in account, to tag local writes with. */
  accountId: string | null;
  /** The local database couldn't be opened (e.g. a development build without expo-sqlite). */
  dbError: string | null;
  /** Makes a new engine for the same session, after the last one was stopped for nothing. */
  restart: () => void;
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
  /**
   * A sync beside the app's main one, for a domain the server may not have: a
   * 404 is no error but `served: false`, with no retries until the next start
   * or Sync Now. It leaves an unfinished change of servers to the main sync.
   */
  optional?: boolean;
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
export function createSync<T extends string>({ open, domain, held, optional }: CreateSyncOptions<T>) {
  let dbOnce: Promise<SyncDb> | null = null;
  const database = () => (dbOnce ??= open());

  const transport = (api: ApiClient) =>
    apiTransport<T>(api, domain.def.name, undefined, domain.part ? domain.def.tables : undefined);

  const Ctx = createContext<SyncContext<T>>({
    store: null,
    db: null,
    engine: null,
    accountId: null,
    dbError: null,
    restart: () => undefined,
  });

  function SyncProvider({ children }: { children: ReactNode }) {
    const { signedIn, api, userId, unfinished } = useSession();
    const [store, setStore] = useState<SqliteStore<T> | null>(null);
    const [db, setDb] = useState<SyncDb | null>(null);
    const [dbError, setDbError] = useState<string | null>(null);
    const [engine, setEngine] = useState<SyncEngine<T> | null>(null);
    const [round, setRound] = useState(0);
    const restart = useCallback(() => setRound((n) => n + 1), []);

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

    // The app was stopped while changing servers: whose data this is says which session goes on.
    useEffect(() => {
      if (!store || !unfinished || optional) return;
      const { userId: accountId, serverId, finish, discard } = unfinished;
      store
        .meta()
        .then((m) => (m.accountId === accountId && m.serverId === serverId ? finish() : discard()))
        .catch((e: unknown) => console.warn('change server:', e instanceof Error ? e.message : e));
    }, [store, unfinished]);

    useEffect(() => {
      if (!store || !signedIn || !api || unfinished) return;
      const onError = (err: unknown) => console.warn('sync:', err instanceof Error ? err.message : err);
      const e = new SyncEngine({
        store,
        transport: transport(api),
        accountId: userId,
        schemaVersion: domain.schemaVersion,
        optional,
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
    }, [store, signedIn, api, userId, unfinished, round]);

    const accountId = signedIn ? userId : null;
    const value = useMemo(
      () => ({ store, db, engine, accountId, dbError, restart }),
      [store, db, engine, accountId, dbError, restart],
    );
    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
  }

  /**
   * The engine's state, for status displays (idle and empty before sign-in).
   * `served` is true until the server says it doesn't have the domain.
   */
  function useSyncStatus(): SyncStatusInfo & { served: boolean } {
    const { engine, store, dbError } = useContext(Ctx);
    const snap = useSyncExternalStore(engine?.subscribe ?? noop, engine?.getSnapshot ?? (() => IDLE));
    const syncNow = useCallback(() => engine?.trigger('manual'), [engine]);
    const resetLocal = useCallback(async () => {
      if (!store) return;
      await store.reset();
      await engine?.refreshCounts();
      engine?.trigger('manual');
    }, [store, engine]);
    return { ...snap, served: snap.served ?? true, available: engine !== null, dbError, syncNow, resetLocal };
  }

  /**
   * Local edits: written to SQLite with their outbox entries in one
   * transaction (and what `also` changes), then synced after a quiet moment.
   * Null until the database is open.
   */
  function useLocalWrite(): ((writes: LocalWrite<T>[], also?: Also) => Promise<void>) | null {
    const { store, engine, accountId } = useContext(Ctx);
    return useMemo(
      () =>
        store
          ? async (writes: LocalWrite<T>[], also?: Also) => {
              await store.write(writes, { accountId, also });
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

  /** For the Change Server screen. Null until the database is open. */
  function useServerChange(): ServerChange | null {
    const { store, engine, restart } = useContext(Ctx);
    const { userId } = useSession();
    return useMemo(() => {
      if (!store) return null;
      const compare = async (accountId: string, serverId: string): Promise<FoundAccount> => {
        const meta = await store.meta();
        // Never synced: there's no server to compare, and the changes are this account's all the same.
        const sameServer = meta.serverId === null || meta.serverId === serverId;
        const same = (meta.accountId ?? userId) === accountId && sameServer;
        return { accountId, serverId, same, unsynced: await store.unsyncedCount() };
      };
      return {
        async look(next) {
          const status = await transport(next.api).status();
          checkSchema(domain.schemaVersion, status.schema);
          return compare(status.account_id, status.server_id);
        },
        async adopt(next, found) {
          const { accountId, serverId } = found;
          const now = await compare(accountId, serverId);
          if (now.same !== found.same || (!now.same && now.unsynced > found.unsynced)) {
            throw new Error('Something changed on this phone meanwhile. Try again.');
          }
          if (now.same) return next.accept({ sameServer: true });
          await next.accept({
            replace: {
              serverId,
              data: async () => {
                // Nothing the old session was still syncing may land in the new account's data.
                engine?.stop();
                try {
                  await store.replaceAccount({ accountId, serverId });
                } catch (e) {
                  restart();
                  throw e;
                }
              },
            },
          });
        },
      };
    }, [store, engine, userId, restart]);
  }

  return { SyncProvider, useSyncStatus, useLocalWrite, useLocalData, useServerChange };
}
