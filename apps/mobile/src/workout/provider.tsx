import { randomUUID } from 'expo-crypto';
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { useSession } from '../session';
import { useLocalData, useLocalWrite, useSyncStatus } from '../sync/provider';
import { deviceAlerts } from './alerts';
import { DeviceKv } from './kv';
import { refreshCatalog } from './library';
import { LiveWorkout, type LiveSnapshot } from './live';

/*
 * One LiveWorkout for the app's lifetime, on the local database. It loads
 * (and so resumes a killed session) as soon as the database is open, checks
 * the rest timer when the app comes back to the foreground, re-reads the
 * local data after each sync (routines and history from other devices), and
 * refreshes the exercise catalog in the background when signed in.
 */

const Ctx = createContext<LiveWorkout | null>(null);

export function LiveWorkoutProvider({ children }: { children: ReactNode }) {
  const { store, db } = useLocalData();
  const write = useLocalWrite();
  const { api } = useSession();
  const { lastSyncedAt } = useSyncStatus();
  const [live, setLive] = useState<LiveWorkout | null>(null);

  // The write function changes with the signed-in account (it tags writes with it).
  const writer = useRef(write);
  useEffect(() => {
    writer.current = write;
  }, [write]);

  useEffect(() => {
    if (!store || !db) return;
    const l = new LiveWorkout({
      rows: (t) => store.rows(t),
      write: async (w) => {
        if (!writer.current) throw new Error('The local database is not open');
        await writer.current(w);
      },
      kv: new DeviceKv(db),
      alerts: deviceAlerts,
      uuid: randomUUID,
    });
    setLive(l);
    void l.load().then(() => {
      // A stale ongoing notification from a session killed mid-rest.
      if (!l.getSnapshot().rest) void deviceAlerts.restCancelled();
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void l.checkRest();
    });
    return () => {
      sub.remove();
      l.stop();
      setLive(null);
    };
  }, [store, db, writer]);

  useEffect(() => {
    if (live && lastSyncedAt) void live.load();
  }, [live, lastSyncedAt]);

  useEffect(() => {
    if (!live || !api || !db) return;
    let on = true;
    refreshCatalog(api, new DeviceKv(db)).then(
      (c) => {
        if (on && c && c.version !== live.getSnapshot().catalogVersion) live.setCatalog(c);
      },
      () => undefined, // offline: the cached catalog stays
    );
    return () => {
      on = false;
    };
  }, [live, api, db]);

  return <Ctx.Provider value={live}>{children}</Ctx.Provider>;
}

const noop = () => () => undefined;
const nothing = () => null;

/** The live workout and its snapshot (null until the local database is open). */
export function useLiveWorkout(): { live: LiveWorkout | null; snap: LiveSnapshot | null } {
  const live = useContext(Ctx);
  const snap = useSyncExternalStore(live?.subscribe ?? noop, live?.getSnapshot ?? nothing);
  return { live, snap };
}
