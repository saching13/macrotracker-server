import type { insights } from '@macrotracker/shared';
import { useToday } from '../ui/today';
import { METRIC_TABLES, metricsView, type MetricsView } from './body';
import { useLive } from './hooks';
import { INSIGHTS_TABLES, insightsRange, insightsView } from './insights';

/* Measurements and Insights, live, as hooks.ts has the diary. */

/** Which metrics are shown and pinned, and every metric's values. Null until the data is open. */
export const useMetrics = (): MetricsView | null => useLive(METRIC_TABLES, metricsView);

/** Null also before the first full sync (`usePlan().synced` tells which). */
export function useInsights(): insights.InsightsData | null {
  const today = useToday();
  return useLive(INSIGHTS_TABLES, (d) => insightsView(d, today), [today]);
}

const META = ['app_meta'] as const;
/** What Insights covers: 30 days until chosen. */
export const useInsightsRange = (): insights.Range => useLive(META, insightsRange) ?? 'days30';
