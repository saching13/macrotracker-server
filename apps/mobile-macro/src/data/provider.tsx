import type { Also, LocalWrite } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { bundledFoods } from '../db/bundled-foods';
import { copyReferenceFoods, hasReferenceFoods } from '../db/reference-foods';
import { useSession } from '../session';
import { useLocalData, useLocalWrite, useSyncStatus } from '../sync/provider';
import * as actions from './actions';
import * as bodyActions from './body';
import { MacroData } from './macro-data';
import * as planActions from './plan-actions';
import { PlanKeeper } from './plan-keeper';
import * as replacing from './replace';

/**
 * `loading`: the database is being opened. `other-account`: it holds another
 * account's data, not to be shown to this one (sync clears it, or Account
 * offers a reset if some of it isn't synced). `error`: it couldn't be opened.
 */
export type DataState = 'loading' | 'ready' | 'other-account' | 'error';

/** The bundled foods. Searching works before they're `ready`, over what's there. */
export type ReferenceFoodsState = 'copying' | 'ready' | 'error';

interface Value {
  data: MacroData | null;
  state: DataState;
  foods: ReferenceFoodsState;
}

const Ctx = createContext<Value>({ data: null, state: 'loading', foods: 'copying' });

/** The local data for every screen, inside the sync provider. Also brings the bundled foods in. */
export function MacroDataProvider({ children }: { children: ReactNode }) {
  const { store, db } = useLocalData();
  const { dbError, lastSyncedAt } = useSyncStatus();
  const { userId } = useSession();
  const write = useLocalWrite();
  // The writer changes with the session; the data (and what it has cached) stays.
  const writer = useRef(write);
  writer.current = write;

  const opened = useMemo(
    () =>
      store && db
        ? new MacroData({
            db,
            store,
            uuid: randomUUID,
            write: async (writes: LocalWrite<SyncTable>[], also?: Also) => {
              if (!writer.current) throw new Error(NOT_OPEN);
              await writer.current(writes, also);
            },
          })
        : null,
    [store, db],
  );
  useEffect(() => () => opened?.stop(), [opened]);

  // The first full sync being done is in the database by the time its status says so.
  useEffect(() => opened?.changed(['sync_state']), [opened, lastSyncedAt]);

  // Whose data it is changes when sync claims it, which clears every table.
  const [owner, setOwner] = useState<{ accountId: string | null } | null>(null);
  useEffect(() => {
    if (!store || !opened) return;
    let live = true;
    const read = () =>
      void store.meta().then(({ accountId }) => {
        if (live) setOwner((o) => (o && o.accountId === accountId ? o : { accountId }));
      });
    read();
    const stop = opened.subscribe(read);
    return () => {
      live = false;
      stop();
    };
  }, [store, opened, userId]);

  const [foods, setFoods] = useState<ReferenceFoodsState>('copying');
  useEffect(() => {
    if (!opened) return;
    if (hasReferenceFoods(opened.db, bundledFoods.version)) {
      setFoods('ready');
      return;
    }
    opened.loadingFoods = true;
    copyOnce(opened)
      .then(
        () => setFoods('ready'),
        (e: unknown) => {
          console.warn('bundled foods:', e instanceof Error ? e.message : e);
          setFoods('error');
        },
      )
      .finally(() => {
        opened.loadingFoods = false;
      });
  }, [opened]);

  const mine = owner !== null && (owner.accountId === null || !userId || owner.accountId === userId);
  const state: DataState = dbError
    ? 'error'
    : !opened || !owner
      ? 'loading'
      : mine
        ? 'ready'
        : 'other-account';
  const value = useMemo(
    () => ({ data: state === 'ready' ? opened : null, state, foods }),
    [opened, state, foods],
  );
  return (
    <Ctx.Provider value={value}>
      <PlanKeeper data={value.data} />
      {children}
    </Ctx.Provider>
  );
}

const NOT_OPEN = 'The diary isn’t open yet. Try again in a moment.';

/** One copy at a time for a database, however often the provider mounts. */
const running = new WeakMap<object, Promise<void>>();
function copyOnce({ db }: MacroData): Promise<void> {
  const now = running.get(db);
  if (now) return now;
  const copy = bundledFoods
    .open()
    .then((path) => copyReferenceFoods(db, { ...bundledFoods, path }))
    .finally(() => running.delete(db));
  running.set(db, copy);
  return copy;
}

/** The data, or null until it can be shown; screens read it through hooks.ts. */
export const useMacroData = (): MacroData | null => useContext(Ctx).data;
export const useDataState = (): DataState => useContext(Ctx).state;
export const useReferenceFoods = (): ReferenceFoodsState => useContext(Ctx).foods;

type Bound<F> = F extends (data: MacroData, ...args: infer A) => Promise<infer R>
  ? (...args: A) => Promise<R>
  : never;
export interface Actions {
  logFoods: Bound<typeof actions.logFoods>;
  updateEntry: Bound<typeof actions.updateEntry>;
  deleteEntry: Bound<typeof actions.deleteEntry>;
  restoreEntry: Bound<typeof actions.restoreEntry>;
  saveFood: Bound<typeof actions.saveFood>;
  archiveFood: Bound<typeof actions.archiveFood>;
  toggleFavorite: Bound<typeof actions.toggleFavorite>;
  saveRecipe: Bound<typeof actions.saveRecipe>;
  archiveRecipe: Bound<typeof actions.archiveRecipe>;
  setMeta: Bound<typeof actions.setMeta>;
  setUnits: Bound<typeof actions.setUnits>;
  setDiaryHours: Bound<typeof actions.setDiaryHours>;
  startGoal: Bound<typeof planActions.startGoal>;
  editGoal: Bound<typeof planActions.editGoal>;
  reopenGoal: Bound<typeof planActions.reopenGoal>;
  deleteGoal: Bound<typeof planActions.deleteGoal>;
  startProgram: Bound<typeof planActions.startProgram>;
  editProgram: Bound<typeof planActions.editProgram>;
  completeCheckIn: Bound<typeof planActions.completeCheckIn>;
  setPartialDay: Bound<typeof planActions.setPartialDay>;
  setUp: Bound<typeof planActions.setUp>;
  skipSetup: Bound<typeof planActions.skipSetup>;
  saveProfile: Bound<typeof planActions.saveProfile>;
  setCheckInDay: Bound<typeof planActions.setCheckInDay>;
  logWeight: Bound<typeof planActions.logWeight>;
  deleteWeight: Bound<typeof planActions.deleteWeight>;
  restoreWeight: Bound<typeof planActions.restoreWeight>;
  saveMeasurements: Bound<typeof bodyActions.saveMeasurements>;
  deleteMeasurement: Bound<typeof bodyActions.deleteMeasurement>;
  restoreMeasurement: Bound<typeof bodyActions.restoreMeasurement>;
  setMetricVisible: Bound<typeof bodyActions.setMetricVisible>;
  setMetricPinned: Bound<typeof bodyActions.setMetricPinned>;
  setInsightsRange: Bound<typeof bodyActions.setInsightsRange>;
  setPhotoPoses: Bound<typeof actions.setPhotoPoses>;
  importHistory: Bound<typeof actions.importHistory>;
  replaceAll: Bound<typeof replacing.replaceAll>;
}

/** Every change a screen can make. Each rejects with a sentence to show. */
export function useActions(): Actions {
  const data = useMacroData();
  return useMemo(() => {
    const bind =
      <A extends unknown[], R>(run: (data: MacroData, ...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        if (!data) throw new Error(NOT_OPEN);
        return run(data, ...args);
      };
    return {
      logFoods: bind(actions.logFoods),
      updateEntry: bind(actions.updateEntry),
      deleteEntry: bind(actions.deleteEntry),
      restoreEntry: bind(actions.restoreEntry),
      saveFood: bind(actions.saveFood),
      archiveFood: bind(actions.archiveFood),
      toggleFavorite: bind(actions.toggleFavorite),
      saveRecipe: bind(actions.saveRecipe),
      archiveRecipe: bind(actions.archiveRecipe),
      setMeta: bind(actions.setMeta),
      setUnits: bind(actions.setUnits),
      setDiaryHours: bind(actions.setDiaryHours),
      startGoal: bind(planActions.startGoal),
      editGoal: bind(planActions.editGoal),
      reopenGoal: bind(planActions.reopenGoal),
      deleteGoal: bind(planActions.deleteGoal),
      startProgram: bind(planActions.startProgram),
      editProgram: bind(planActions.editProgram),
      completeCheckIn: bind(planActions.completeCheckIn),
      setPartialDay: bind(planActions.setPartialDay),
      setUp: bind(planActions.setUp),
      skipSetup: bind(planActions.skipSetup),
      saveProfile: bind(planActions.saveProfile),
      setCheckInDay: bind(planActions.setCheckInDay),
      logWeight: bind(planActions.logWeight),
      deleteWeight: bind(planActions.deleteWeight),
      restoreWeight: bind(planActions.restoreWeight),
      saveMeasurements: bind(bodyActions.saveMeasurements),
      deleteMeasurement: bind(bodyActions.deleteMeasurement),
      restoreMeasurement: bind(bodyActions.restoreMeasurement),
      setMetricVisible: bind(bodyActions.setMetricVisible),
      setMetricPinned: bind(bodyActions.setMetricPinned),
      setInsightsRange: bind(bodyActions.setInsightsRange),
      setPhotoPoses: bind(actions.setPhotoPoses),
      importHistory: bind(actions.importHistory),
      replaceAll: bind(replacing.replaceAll),
    };
  }, [data]);
}
