import {
  allRecordsResponse,
  calendarQuery,
  calendarResponse,
  distributionQuery,
  distributionResponse,
  errorBody,
  exerciseChartQuery,
  exerciseChartResponse,
  exerciseHistory,
  exerciseHistoryQuery,
  exerciseRecordsResponse,
  fitnessIdParam,
  mainExercisesQuery,
  mainExercisesResponse,
  muscleSetsQuery,
  muscleSetsResponse,
  overviewQuery,
  overviewResponse,
  recoveryQuery,
  recoveryResponse,
  reportQuery,
  reportResponse,
  strengthLevelResponse,
  summaryQuery,
  summaryResponse,
  trendQuery,
  trendResponse,
} from '@macrotracker/shared';
import type { FitnessStatsService } from '../../services/fitness-stats.js';
import { actorOf, errors, fitnessGuards, security, type FitnessApp } from './common.js';

const DEFINITIONS =
  'Warm-ups never count. Volume is load × reps over working sets; the load is the weight as entered (a total), ' +
  'plus the logged body weight for bodyweight exercises (minus the assistance for assisted ones). e1RM is ' +
  'Epley’s, for 1–12 reps. Days, weeks, months and years are each workout’s `local_date`.';

/** Records, charts, `stats/*`, reports, the calendar and the summary: all derived on each request. */
export function statsRoutes(app: FitnessApp, { stats }: { stats: FitnessStatsService }) {
  const guard = fitnessGuards(app);
  const tags = ['fitness stats'];
  const bad = { 400: errorBody, ...errors };

  app.get(
    '/exercises/:id/history',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'An exercise’s sessions, newest first',
        description:
          'Every workout with the exercise, its sets (warm-ups included), volume, best e1RM and the record ' +
          'kinds it set. `from` and `to` are local dates; pages follow `next_cursor`. ' +
          DEFINITIONS,
        security,
        params: fitnessIdParam,
        querystring: exerciseHistoryQuery,
        response: { 200: exerciseHistory, 404: errorBody, ...bad },
      },
    },
    async (req) => stats.history(actorOf(req), req.params.id, req.query),
  );

  app.get(
    '/exercises/:id/records',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'An exercise’s all-time records and set records',
        description:
          'Heaviest weight, best e1RM, best set volume, best session volume, most reps, longest time and ' +
          'longest distance, each with the workout it came from (a tie stays with the earlier one); plus the ' +
          'heaviest weight for each rep count 1–20. Derived from the sets every time, so editing or deleting a ' +
          'workout changes them. ' +
          DEFINITIONS,
        security,
        params: fitnessIdParam,
        response: { 200: exerciseRecordsResponse, 404: errorBody, ...errors },
      },
    },
    async (req) => stats.records(actorOf(req), req.params.id),
  );

  app.get(
    '/exercises/:id/chart',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'One metric of an exercise, one point per session',
        description: 'Oldest first; sessions without the metric are left out. ' + DEFINITIONS,
        security,
        params: fitnessIdParam,
        querystring: exerciseChartQuery,
        response: { 200: exerciseChartResponse, 404: errorBody, ...bad },
      },
    },
    async (req) => stats.chart(actorOf(req), req.params.id, req.query),
  );

  app.get(
    '/exercises/:id/strength-level',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Strength level against a standard (squat, bench press, deadlift)',
        description:
          'The best e1RM against bodyweight multiples per level (beginner … elite), scaled by sex and, from 40, ' +
          'age; body weight is the weigh-in on the lift’s date and sex and birth date come from the profile. The ' +
          'standards are self-derived round numbers, not a ranking of other users. Other exercises answer with ' +
          '`lift: null`; without a weigh-in or the profile’s sex, `level` is null.',
        security,
        params: fitnessIdParam,
        response: { 200: strengthLevelResponse, 404: errorBody, ...errors },
      },
    },
    async (req) => stats.strengthLevel(actorOf(req), req.params.id),
  );

  app.get(
    '/records',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'All-time records for every exercise done',
        description: 'Most-done exercises first. ' + DEFINITIONS,
        security,
        response: { 200: allRecordsResponse, ...errors },
      },
    },
    async (req) => stats.allRecords(actorOf(req)),
  );

  app.get(
    '/stats/overview',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The profile header and the last 7 days',
        description:
          'Total workouts, this week’s totals, the 7 days ending `today` (your local date) with the muscles ' +
          'trained (effective sets: primary 1, secondary 0.5), the weekly streak and lifetime totals. ' +
          DEFINITIONS,
        security,
        querystring: overviewQuery,
        response: { 200: overviewResponse, ...bad },
      },
    },
    async (req) => stats.overview(actorOf(req), req.query),
  );

  app.get(
    '/stats/trend',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'One metric per week, month or year (the profile bar chart)',
        description:
          'Every bucket between `from` and `to` (default: the first and last workout days), empty ones 0. ' +
          DEFINITIONS,
        security,
        querystring: trendQuery,
        response: { 200: trendResponse, ...bad },
      },
    },
    async (req) => stats.trend(actorOf(req), req.query),
  );

  app.get(
    '/stats/muscles/sets',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Effective sets per muscle over time',
        description:
          'A working set counts 1 for the primary muscle and 0.5 for each secondary one. `muscles` is a ' +
          'comma-separated list (default: every muscle trained in the range).',
        security,
        querystring: muscleSetsQuery,
        response: { 200: muscleSetsResponse, ...bad },
      },
    },
    async (req) => stats.muscleSets(actorOf(req), req.query),
  );

  app.get(
    '/stats/muscles/distribution',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Share of sets, volume, workouts and time per muscle, against the previous period',
        description:
          'The previous period is the same number of days just before `from`. A workout’s duration is split ' +
          'across its muscles by their share of its effective sets. ' +
          DEFINITIONS,
        security,
        querystring: distributionQuery,
        response: { 200: distributionResponse, ...bad },
      },
    },
    async (req) => stats.distribution(actorOf(req), req.query),
  );

  app.get(
    '/stats/main-exercises',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The most-logged exercises',
        description: 'Most sessions first, then most sets; with each one’s best e1RM in the range.',
        security,
        querystring: mainExercisesQuery,
        response: { 200: mainExercisesResponse, ...bad },
      },
    },
    async (req) => stats.mainExercises(actorOf(req), req.query),
  );

  app.get(
    '/stats/muscles/recovery',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'A 0–100 recovery score per muscle (the body graph’s recovery mode)',
        description:
          'A planning hint, not physiology. Each workout’s effective sets for a muscle decay with a 48-hour ' +
          'half-life (longer for big sessions, up to 96 hours) and fade out over a week; the score is 100 minus ' +
          'that load as a share of 10 sets. `now` is your current instant. "Last trained" looks back 60 days.',
        security,
        querystring: recoveryQuery,
        response: { 200: recoveryResponse, ...bad },
      },
    },
    async (req) => stats.recovery(actorOf(req), req.query),
  );

  app.get(
    '/stats/report',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The monthly report or the year in review, for any month or year',
        description:
          'Totals against the previous month or year, muscle distribution, PRs set, workout days, top ' +
          'exercises and the longest weekly streak; a year adds each month and the busiest one. ' +
          DEFINITIONS,
        security,
        querystring: reportQuery,
        response: { 200: reportResponse, ...bad },
      },
    },
    async (req) => stats.report(actorOf(req), req.query),
  );

  app.get(
    '/calendar',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Training days (the heatmap) and the weekly streak',
        description: 'Days in `from`–`to` with a workout, oldest first, and the streak as of `to`.',
        security,
        querystring: calendarQuery,
        response: { 200: calendarResponse, ...bad },
      },
    },
    async (req) => stats.calendar(actorOf(req), req.query),
  );

  app.get(
    '/summary',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The last few weeks of training, with the diary joined in',
        description:
          'The `weeks` weeks up to `today` (the current week is one): totals, streak, volume per muscle, top ' +
          'lifts, PRs, weekly volume against the average weigh-in, and average calories and protein (also per kg ' +
          'of body weight) on training vs rest days, over fully logged diary days. ' +
          DEFINITIONS,
        security,
        querystring: summaryQuery,
        response: { 200: summaryResponse, ...bad },
      },
    },
    async (req) => stats.summary(actorOf(req), req.query),
  );
}
