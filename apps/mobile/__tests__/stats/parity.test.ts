import {
  CHART_METRICS,
  STAT_BUCKETS,
  TREND_METRICS,
  type WeekStart,
  muscleRecovery,
  workoutTotals,
} from '@macrotracker/shared';
import * as stats from '../../src/stats/compute';
import { type StatsData, localRows, statsData } from '../../src/stats/data';
import { expected, fixtureWrites, input } from '../../test/stats';
import { ManualClock } from '../../test/timers';
import { workoutPhone } from '../../test/workout';

/*
 * The phone's statistics are the server's: the golden history
 * (fixtures/fitness/stats/input.json) goes into the phone's SQLite database
 * as synced rows, comes back out through LiveWorkout's snapshot and the
 * stats data path (src/stats), and every number must equal the golden
 * outputs the server's tests pin (expected.json, from the same shared
 * functions). Nutrition (the summary) and the calendar aren't phone screens.
 */

/** The fixture on a phone, read back through the app's own path. */
async function phoneData(): Promise<(weekStart: WeekStart) => StatsData> {
  const phone = await workoutPhone(new ManualClock(), { localDate: input.query.today });
  await phone.seed(fixtureWrites());
  await phone.live.load();
  const snap = phone.live.getSnapshot();
  // w08 has no end: the phone holds it as the live session, the server as just another workout.
  expect(snap.session?.workout.id).toBe('w08');
  const sources = { bodyWeights: input.body_weights, profile: input.profile };
  return (weekStart) => statsData(localRows(snap.past, snap.session), snap.exercises, sources, weekStart);
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe('statistics on the phone match the server’s golden outputs', () => {
  let load: (weekStart: WeekStart) => StatsData;
  beforeAll(async () => {
    load = await phoneData();
  });

  describe.each(['mon', 'sun'] as const)('week starting %s', (weekStart) => {
    const exp = () => expected[weekStart]!;
    const q = input.query;
    const range = { from: q.from, to: q.to };

    it('per-workout totals and PRs', () => {
      const d = load(weekStart);
      const actual = Object.fromEntries(
        d.workouts.map((w) => [w.id, { totals: workoutTotals(w, d.ctx), prs: d.prs().get(w.id) }]),
      );
      expect(json(actual)).toEqual(exp().workouts);
    });

    it('exercise records, charts and strength level', () => {
      const d = load(weekStart);
      const ids = Object.keys(input.exercises);
      expect(json(Object.fromEntries(ids.map((id) => [id, stats.records(d, id)])))).toEqual(exp().records);
      const charts = Object.fromEntries(
        ['bench', 'pullup', 'plank', 'run'].map((id) => [
          id,
          Object.fromEntries(CHART_METRICS.map((m) => [m, stats.chart(d, id, m)])),
        ]),
      );
      expect(json(charts)).toEqual(exp().charts);
      const strength = Object.fromEntries(
        ['bench', 'squat', 'deadlift', 'curl'].map((id) => [id, stats.strength(d, id)]),
      );
      expect(json(strength)).toEqual(exp().strength);
    });

    it('overview, trends, muscle sets, distribution and main exercises', () => {
      const d = load(weekStart);
      expect(json(stats.overview(d, q.today))).toEqual(exp().overview);
      const trend = Object.fromEntries(
        STAT_BUCKETS.map((b) => [
          b,
          Object.fromEntries(TREND_METRICS.map((m) => [m, stats.trend(d, m, b, range)])),
        ]),
      );
      expect(json(trend)).toEqual(exp().trend);
      expect(json(stats.muscleSets(d, 'week', range))).toEqual(exp().muscle_sets);
      expect(json(stats.distribution(d, { from: '2026-11-01', to: '2026-12-31' }))).toEqual(
        exp().distribution,
      );
      expect(json(stats.topExercises(d, range))).toEqual(exp().main_exercises);
    });

    it('recovery', () => {
      const d = load(weekStart);
      const golden = exp().recovery as Record<string, { muscle: string; score: number }[]>;
      const at = { now: q.now, next_day: '2026-12-10T08:00:00Z', in_a_week: '2026-12-16T08:00:00Z' };
      for (const [k, now] of Object.entries(at)) {
        // Over the phone's workouts, exactly the golden list.
        const all = muscleRecovery(d.workouts, d.ctx, now).filter((m) => m.last_trained_at !== null);
        expect(json(all)).toEqual(golden[k]);
        // The screen's call looks back 60 days for "last trained", as the server's endpoint does; scores don't change.
        const screen = new Map(stats.recovery(d, now).map((m) => [m.muscle, m.score]));
        for (const g of golden[k]!) expect(screen.get(g.muscle as never)).toBe(g.score);
      }
    });

    it('monthly report and year in review', () => {
      const d = load(weekStart);
      expect(json(stats.report(d, 'month', '2026-11-15'))).toEqual(exp().report_month);
      expect(json(stats.report(d, 'year', '2026-06-01'))).toEqual(exp().report_year);
    });
  });
});
