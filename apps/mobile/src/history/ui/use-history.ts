import type { StatsContext, WeekStart, WorkoutPr } from '@macrotracker/shared';
import { useMemo } from 'react';
import { weekStartOf } from '../../routines/planned';
import { libraryContext } from '../../workout/derive';
import { type LiveSnapshot, localDateOf } from '../../workout/live';
import { type FeedCard, feedCards, historyPrs } from '../feed';

export interface HistoryData {
  ctx: StatsContext;
  /** Every finished workout's PRs, by workout id. */
  prs: Map<string, WorkoutPr[]>;
  /** Newest first. */
  cards: FeedCard[];
  weekStart: WeekStart;
  today: string;
}

/** The history's derived data, worked out again only when the history or library changes. */
export function useHistory(snap: LiveSnapshot | null): HistoryData | null {
  const history = snap?.history;
  // Archived exercises too: their past sets still count as the server counts them.
  const library = snap?.exercises;
  const schedule = snap?.schedule ?? null;
  const today = localDateOf(Date.now());
  return useMemo(() => {
    if (!history || !library) return null;
    const ctx = libraryContext(library);
    const prs = historyPrs(history, ctx);
    return { ctx, prs, cards: feedCards(history, ctx, prs), weekStart: weekStartOf(schedule), today };
  }, [history, library, schedule, today]);
}
