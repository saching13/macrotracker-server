import { type ReactNode, createContext, useContext, useMemo, useRef } from 'react';
import { weekStartOf } from '../routines/planned';
import type { LiveSnapshot } from '../workout/live';
import { NO_SOURCES, type StatsData, type StatsSources, localRows, statsData } from './data';

const SourcesCtx = createContext<StatsSources>(NO_SOURCES);

/**
 * Where body weight and the profile come from. Nothing provides them yet (the
 * macro data isn't on the phone), so the default is none; a later phase wraps
 * the app in this with the real sources.
 */
export function StatsSourcesProvider({ sources, children }: { sources: StatsSources; children: ReactNode }) {
  return <SourcesCtx.Provider value={sources}>{children}</SourcesCtx.Provider>;
}

export const useStatsSources = () => useContext(SourcesCtx);

/**
 * The statistics' data from the live workout's snapshot, built again only when
 * the workouts, the library, the sources or the week start change. While the
 * screen isn't focused (`active` false) it keeps the last data, so a tab left
 * mounted doesn't recompute on every set of a live workout. With no loaded
 * snapshot (signed out, or another account's still loading) it's null and the
 * last data is dropped: a screen shows its loading state, never the previous
 * account's statistics.
 */
export function useStatsData(snap: LiveSnapshot | null, active = true): StatsData | null {
  const sources = useStatsSources();
  const loaded = snap?.loaded ?? false;
  const past = snap?.past;
  const session = snap?.session ?? null;
  const exercises = snap?.exercises;
  const weekStart = weekStartOf(snap?.schedule ?? null);
  const last = useRef<StatsData | null>(null);
  const fresh = useMemo(() => {
    if (!active || !loaded || !past || !exercises) return null;
    return statsData(localRows(past, session), exercises, sources, weekStart);
  }, [active, loaded, past, session, exercises, sources, weekStart]);
  if (!loaded || !past || !exercises) {
    last.current = null;
    return null;
  }
  if (fresh) last.current = fresh;
  return active ? fresh : last.current;
}
