import type { engine, plan } from '@macrotracker/shared';
import { type DependencyList, useCallback, useMemo, useSyncExternalStore } from 'react';
import { user_profile } from '../db/schema';
import { readPref } from '../prefs/prefs';
import { useSession } from '../session';
import { useToday } from '../ui/today';
import type { LocalTable, MacroData } from './macro-data';
import {
  PLAN_TABLES,
  type PlanView,
  checkInPreview,
  currentWeek,
  goalList,
  isSynced,
  partialDayList,
  planView,
  programDraft,
  weightList,
} from './plan';
import { useMacroData } from './provider';
import type { DayTargets, PartialDay } from './types';

/*
 * The plan, live, as hooks.ts has the diary. Null means the data isn't open
 * yet. Today is the local date, so everything moves on at midnight too.
 */

const none = () => () => undefined;

/** As in hooks.ts. */
function useLive<R>(
  tables: readonly LocalTable[],
  read: (data: MacroData) => R,
  deps: DependencyList = [],
): R | null {
  const data = useMacroData();
  const getVersion = useCallback(() => data?.version(tables) ?? 0, [data, tables]);
  const version = useSyncExternalStore(data?.subscribe ?? none, getVersion);
  // `read` is new each render; `deps` is what it uses.
  return useMemo(() => (data ? read(data) : null), [data, version, ...deps]);
}

/** The profile, goal and program in use, the estimate, and when the next check-in is. */
export function usePlan(): PlanView | null {
  const today = useToday();
  return useLive(PLAN_TABLES, (d) => planView(d, today), [today]);
}

const GOALS = ['goals'] as const;
/** Every goal, newest first. */
export const useGoals = (): plan.GoalRow[] | null => useLive(GOALS, goalList);

/** What a check-in today would change; `undefined` when there's nothing to go on yet. */
export function useCheckInPreview(): plan.CheckInPreview | null | undefined {
  const today = useToday();
  return useLive(PLAN_TABLES, (d) => checkInPreview(d, today) ?? undefined, [today]);
}

const TARGETS = ['targets'] as const;
/** What each weekday has now, Monday first: from the targets in effect today. */
export function useCurrentWeek(): (DayTargets | null)[] | null {
  const today = useToday();
  return useLive(TARGETS, (d) => currentWeek(d, today), [today]);
}

/**
 * Days that look partly logged, and those marked so, newest first; null looks
 * through all history. Empty before the first full sync.
 */
export function useLikelyPartialDays(lookbackDays: number | null): PartialDay[] | null {
  const today = useToday();
  return useLive(PLAN_TABLES, (d) => partialDayList(d, today, lookbackDays), [today, lookbackDays]);
}

/** The week a program with these choices would give; null also when there's nothing to go on yet. */
export function useProgramDraft(choices: plan.ProgramChoices): engine.WeekPlan | null {
  const today = useToday();
  // By what they say: a screen may make the object anew each time it draws.
  return useLive(PLAN_TABLES, (d) => programDraft(d, choices, today), [today, JSON.stringify(choices)]);
}

const WEIGHTS = ['weight_entries'] as const;
/** Every weigh-in: the newest date first, then the newest made. */
export const useWeights = (): plan.WeightRow[] | null => useLive(WEIGHTS, weightList);

const SETUP = ['user_profile', 'sync_state', 'prefs'] as const;
/** Whether to offer setup: the whole account is here, has no profile, and hasn't skipped it on this phone. */
export function useSetupNeeded(): boolean {
  const { userId } = useSession();
  const needed = useLive(
    SETUP,
    (d) =>
      userId !== null &&
      isSynced(d) &&
      d.db.select().from(user_profile).get() === undefined &&
      !(readPref(d.db, 'setup_skipped') ?? []).includes(userId),
    [userId],
  );
  return needed ?? false;
}
