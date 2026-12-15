import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CIRCUMFERENCES,
  EQUIPMENT,
  EXERCISE_TYPES,
  MUSCLE_GROUPS,
  SET_TYPES,
  createRoutineBody,
  createScheduleMoveBody,
  createWorkoutBody,
  engine,
  replaceWorkoutExercisesBody,
  scheduleNextQuery,
  updateWorkoutBody,
  exerciseHistoryQuery,
  fitnessRowSchemas,
  workoutQuery,
  LOAD_POLICIES,
  platesQuery,
  type CreateWorkoutBody,
  type FitExercise,
  type Scope,
} from '@macrotracker/shared';
import { displayLengthToCm, displayToKg, kgToDisplay } from '@macrotracker/shared/units';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { AuthContext } from '../plugins/auth.js';
import { FitnessCatalog } from '../services/fitness-catalog.js';
import { FitnessDataService } from '../services/fitness-data.js';
import { FitnessStatsService } from '../services/fitness-stats.js';
import type { SyncActor } from '../services/sync.js';
import { version } from '../version.js';
import { mountMcp, run } from './mcp-common.js';

/** The fitness MCP server (Streamable HTTP). Its OAuth resource metadata is under /.well-known. */
export const FITNESS_MCP_PATH = '/fitness/mcp';

const INSTRUCTIONS = `MacroTracker Fitness: the user's workouts, exercises, routines, schedule and training statistics.
- Dates are the user's local calendar days (YYYY-MM-DD); pass them when you know them, otherwise "today" is taken in the server's timezone. Instants (started_at, ended_at) are ISO-8601 with an offset.
- Everything is stored in kg, seconds and meters. Tools that take weights take a \`unit\` (kg or lb; the user's own by default) and convert. Weights are totals as entered (no per-hand doubling).
- Logging is for workouts already done, never live. log_workout works in two steps: call it without confirm to get a preview (exercises matched by name, weights in kg, the PRs it would set), show the user, then call again with the same \`id\` and confirm: true. Reusing the id means a retry never duplicates the workout.
- Find exercises with search_exercises and prefer passing exercise_id; a name that matches several exercises is flagged and must be resolved first.
- suggest_next_session gives the scheduled routine with targets and the reason for each.
- Ask the user before changing or deleting anything; those tools need confirm: true.`;

/** What the caller may do, from token scopes and the server's MCP flags. */
function allowed(auth: AuthContext, config: Config) {
  const has = (s: Scope) => auth.scopes === null || auth.scopes.has(s);
  return {
    read: has('fitness:read'),
    write: config.MCP_WRITE_ENABLED && has('fitness:write'),
    destroy: config.MCP_DESTROY_ENABLED && has('fitness:destroy'),
  };
}

const rows = fitnessRowSchemas;
const localDate = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const confirm = z.literal(true).describe('Must be true: confirms the change with the user first.');
const unit = z
  .enum(['kg', 'lb'])
  .optional()
  .describe("Weight unit of the weights given; the user's own by default.");
const id = rows.fit_workouts.shape.id;

/** A set as an agent gives it: weights in `unit`. */
const setInput = z.object({
  id: id
    .optional()
    .describe('update_workout: the set’s id (from get_workout); else sets line up by position.'),
  type: z.enum(SET_TYPES).optional().describe('normal (default), warmup, dropset, failure or rest_pause'),
  weight: z.number().min(0).optional(),
  reps: rows.fit_workout_sets.shape.reps.optional(),
  duration_s: z.number().min(0).optional(),
  distance_m: z.number().min(0).optional(),
  rpe: rows.fit_workout_sets.shape.rpe.optional(),
  rir: rows.fit_workout_sets.shape.rir.optional(),
});
const exerciseInput = z.object({
  id: id
    .optional()
    .describe(
      'update_workout: the workout exercise’s id (from get_workout); else it lines up by position with the same exercise.',
    ),
  exercise_id: z.string().optional().describe('From search_exercises; preferred over name.'),
  name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('Matched against titles and aliases when no id is given.'),
  notes: z.string().max(4000).optional(),
  superset_group: z.number().int().min(0).max(1000).optional(),
  sets: z.array(setInput).max(20),
});
type ExerciseInput = z.infer<typeof exerciseInput>;

const routineSetInput = z.object({
  type: z.enum(SET_TYPES).optional(),
  reps_min: z.number().int().min(0).optional(),
  reps_max: z.number().int().min(0).optional(),
  weight: z.number().min(0).optional(),
  duration_s: z.number().min(0).optional(),
  distance_m: z.number().min(0).optional(),
  rpe_target: rows.fit_routine_sets.shape.rpe_target.optional(),
  rir_target: rows.fit_routine_sets.shape.rir_target.optional(),
});
const routineExerciseInput = z.object({
  exercise_id: z.string(),
  alternates: z.array(z.string()).max(20).optional(),
  rest_seconds: z.number().int().min(0).optional(),
  superset_group: z.number().int().min(0).max(1000).optional(),
  notes: z.string().max(4000).optional(),
  progression: rows.fit_routine_exercises.shape.progression
    .optional()
    .describe(
      'rule: linear | greyskull | double | triple | time; increment with increment_unit kg | lb | s; stall_limit misses before a deload of deload_percent.',
    ),
  sets: z.array(routineSetInput).max(20),
});

/** Lower case, punctuation as spaces (as the exercise search does). */
const normalize = (x: string) =>
  x
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Rejects what the REST body schema would reject, as a tool error. */
function parsed<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  throw new AppError(400, code, `${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'invalid'}`);
}

const round2 = (x: number) => Number(x.toFixed(2));

interface Resolved {
  given: string;
  match: 'id' | 'exact' | 'only' | 'ambiguous' | 'none';
  exercise: Pick<FitExercise, 'id' | 'title'> | null;
  candidates?: Pick<FitExercise, 'id' | 'title'>[];
}

function buildServer(
  data: FitnessDataService,
  stats: FitnessStatsService,
  actor: SyncActor,
  can: ReturnType<typeof allowed>,
  timeZone: string,
) {
  const today = () => engine.localToday(new Date(), timeZone);
  const server = new McpServer({ name: 'macrotracker-fitness', version }, { instructions: INSTRUCTIONS });
  const read = { readOnlyHint: true, openWorldHint: false };
  const change = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
  const add = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
  const userUnit = async (given: 'kg' | 'lb' | undefined) =>
    given ?? (await data.settings(actor)).unit_weight;

  /** Each exercise by id, else by name: exact title, or the only match; several are ambiguous. */
  const resolve = (exercises: ExerciseInput[]) =>
    Promise.all(
      exercises.map(async (e): Promise<Resolved> => {
        if (e.exercise_id) {
          const x = await data.exercise(actor, e.exercise_id);
          return { given: e.exercise_id, match: 'id', exercise: { id: x.id, title: x.title } };
        }
        if (!e.name) throw new AppError(400, 'no_exercise', 'Give each exercise an exercise_id or a name');
        const found = await data.exercises(actor, { q: e.name, limit: 5 });
        const slim = found.map((x) => ({ id: x.id, title: x.title }));
        const exact = found.filter((x) => normalize(x.title) === normalize(e.name!));
        if (exact.length === 1)
          return { given: e.name, match: 'exact', exercise: slim[found.indexOf(exact[0]!)]! };
        if (found.length === 1) return { given: e.name, match: 'only', exercise: slim[0]! };
        return {
          given: e.name,
          match: found.length === 0 ? 'none' : 'ambiguous',
          exercise: null,
          candidates: slim,
        };
      }),
    );
  const unresolved = (r: Resolved[]) => r.filter((x) => x.exercise === null);

  /** Workout exercises for the REST body: resolved ids, weights in kg. */
  const toKg = (exercises: ExerciseInput[], resolved: Resolved[], u: 'kg' | 'lb') =>
    exercises.map((e, i) => ({
      id: e.id,
      exercise_id: resolved[i]!.exercise!.id,
      notes: e.notes,
      superset_group: e.superset_group,
      sets: e.sets.map((x) => ({
        id: x.id,
        type: x.type ?? 'normal',
        weight_kg: x.weight === undefined ? undefined : displayToKg(x.weight, u),
        reps: x.reps,
        duration_s: x.duration_s,
        distance_m: x.distance_m,
        rpe: x.rpe,
        rir: x.rir,
      })),
    }));

  // ── Reads ──

  if (can.read) {
    server.registerTool(
      'search_exercises',
      {
        title: 'Search exercises',
        description:
          'The catalog plus the user’s custom exercises. Every word of `query` must appear in the title or an alias.',
        inputSchema: {
          query: z.string().max(200).optional(),
          muscle: z.enum(MUSCLE_GROUPS).optional().describe('Primary muscle'),
          equipment: z.enum(EQUIPMENT).optional(),
          custom: z.boolean().optional().describe('Only custom (true) or only catalog (false) exercises'),
          limit: z.number().int().min(1).max(100).optional(),
        },
        annotations: read,
      },
      (a) =>
        run(async () => ({
          exercises: (
            await data.exercises(actor, {
              q: a.query,
              muscle: a.muscle,
              equipment: a.equipment,
              custom: a.custom,
              limit: a.limit ?? 20,
            })
          ).map((x) => ({
            id: x.id,
            title: x.title,
            type: x.type,
            equipment: x.equipment,
            primary_muscle: x.primary_muscle,
            is_custom: x.is_custom,
          })),
        })),
    );
    server.registerTool(
      'get_exercise',
      {
        title: 'Exercise',
        description: 'One exercise: type, equipment, muscles, aliases, notes and how-to.',
        inputSchema: { exercise_id: z.string() },
        annotations: read,
      },
      ({ exercise_id }) => run(() => data.exercise(actor, exercise_id)),
    );
    server.registerTool(
      'list_workouts',
      {
        title: 'Workouts',
        description:
          'The workout feed, newest first: title, date, duration, volume (kg), set count and PRs. Pass next_cursor back as cursor for older ones.',
        inputSchema: {
          from: localDate.optional(),
          to: localDate.optional(),
          cursor: z.string().max(512).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        },
        annotations: read,
      },
      (a) => run(async () => data.workouts(actor, parsed(workoutQuery, a, 'invalid_query'))),
    );
    server.registerTool(
      'get_workout',
      {
        title: 'Workout',
        description:
          'One workout with exercises and sets (kg), the previous values for each set, and the PRs it set.',
        inputSchema: { workout_id: id },
        annotations: read,
      },
      ({ workout_id }) => run(() => data.workout(actor, workout_id)),
    );
    server.registerTool(
      'get_exercise_history',
      {
        title: 'Exercise history',
        description: 'An exercise’s sessions, newest first: sets (kg), e1RM, volume and PRs.',
        inputSchema: {
          exercise_id: z.string(),
          from: localDate.optional(),
          to: localDate.optional(),
          cursor: z.string().max(512).optional(),
          limit: z.number().int().min(1).max(200).optional(),
        },
        annotations: read,
      },
      ({ exercise_id, ...q }) =>
        run(() => stats.history(actor, exercise_id, parsed(exerciseHistoryQuery, q, 'invalid_query'))),
    );
    server.registerTool(
      'get_records',
      {
        title: 'Personal records',
        description:
          'With exercise_id: that exercise’s records (heaviest, e1RM, best set and session volume, most reps, best time) and set records per rep count. Without: every exercise’s all-time records.',
        inputSchema: { exercise_id: z.string().optional() },
        annotations: read,
      },
      ({ exercise_id }) =>
        run(() => (exercise_id ? stats.records(actor, exercise_id) : stats.allRecords(actor))),
    );
    server.registerTool(
      'get_training_summary',
      {
        title: 'Training summary',
        description:
          'The last `weeks` weeks to today: sessions, volume per muscle, streak, top lifts, PRs, weekly volume against body weight, and calories and protein on training vs rest days.',
        inputSchema: { weeks: z.number().int().min(1).max(52).optional(), today: localDate.optional() },
        annotations: read,
      },
      (a) => run(() => stats.summary(actor, { today: a.today ?? today(), weeks: a.weeks ?? 4 })),
    );
    server.registerTool(
      'get_training_nutrition',
      {
        title: 'Training and nutrition',
        description:
          'The macro diary joined with training: average calories, protein and protein per kg of body weight on training days vs rest days (fully logged days only), and weekly training volume against body weight.',
        inputSchema: { weeks: z.number().int().min(1).max(52).optional(), today: localDate.optional() },
        annotations: read,
      },
      (a) =>
        run(async () => {
          const s = await stats.summary(actor, { today: a.today ?? today(), weeks: a.weeks ?? 4 });
          return {
            from: s.from,
            to: s.to,
            nutrition: s.nutrition,
            by_week: s.by_week.map((w) => ({
              start: w.start,
              workouts: w.workouts,
              volume_kg: w.volume_kg,
              body_weight_kg: w.body_weight_kg,
            })),
          };
        }),
    );
    server.registerTool(
      'list_routines',
      {
        title: 'Routines',
        description: 'The user’s routines with their exercises, sets, rep ranges and progression rules.',
        annotations: read,
      },
      () => run(async () => ({ routines: await data.routines(actor) })),
    );
    server.registerTool(
      'get_routine',
      {
        title: 'Routine',
        description: 'One routine with its exercises, sets, rep ranges and progression rules.',
        inputSchema: { routine_id: id },
        annotations: read,
      },
      ({ routine_id }) => run(() => data.routine(actor, routine_id)),
    );
    server.registerTool(
      'suggest_next_session',
      {
        title: 'Next session',
        description:
          'The next session on the user’s schedule (weekly or rotation, moves applied) and its plan: every set’s target weight and reps with the reason (e.g. "+2.5 kg: hit 3×8 last time", "deload −10%: stalled 3×"). Pass routine_id for a routine that isn’t scheduled.',
        inputSchema: { today: localDate.optional(), routine_id: id.optional() },
        annotations: read,
      },
      (a) =>
        run(async () => {
          const day = parsed(scheduleNextQuery, { today: a.today ?? today() }, 'invalid_query').today;
          const next = a.routine_id ? null : await data.nextSession(actor, day);
          const routineId = a.routine_id ?? next?.routine_id;
          if (!routineId) return { next: null, plan: null, note: 'No schedule, or nothing scheduled soon.' };
          const plan = await data.sessionPlan(actor, routineId);
          return {
            next,
            plan: {
              ...plan,
              exercises: plan.exercises.map((e) => ({
                ...e,
                sets: e.sets.map((x) => ({
                  ...x,
                  weight: x.weight_kg === null ? null : round2(kgToDisplay(x.weight_kg, plan.unit)),
                })),
              })),
            },
          };
        }),
    );
    server.registerTool(
      'plate_math',
      {
        title: 'Plate math',
        description:
          'How the user’s gym (the active one unless gym_id is given) loads a weight: the closest weight it can load and how (bar and plates per side, e.g. "20 + 2×(20, 5)"; the dumbbell; the machine pin and add-ons), with the closest lighter and heavier loads. Pass exercise_id (its equipment, and a bar or machine listed for it) or equipment (barbell by default). Weights come back in the gym’s unit.',
        inputSchema: {
          weight: z.number().min(0).max(2000),
          unit: z.enum(['kg', 'lb']).optional().describe('Unit of `weight`; the gym’s unit by default.'),
          gym_id: id.optional(),
          exercise_id: id.optional(),
          equipment: z.enum(EQUIPMENT).optional(),
          policy: z
            .enum(LOAD_POLICIES)
            .optional()
            .describe('nearest (default), down (at most the weight) or up (at least the weight).'),
        },
        annotations: read,
      },
      (a) => run(() => data.plateMath(actor, parsed(platesQuery, a, 'invalid_query'))),
    );
    server.registerTool(
      'list_gyms',
      {
        title: 'Gyms',
        description:
          'The user’s gyms (bars, plates with counts, dumbbells, kettlebells, machine stacks) and which one is active (targets round to what it can load).',
        annotations: read,
      },
      () => run(() => data.gyms(actor)),
    );
  }

  // ── Writes ──

  if (can.write) {
    server.registerTool(
      'log_workout',
      {
        title: 'Log a workout',
        description:
          'Logs a workout already done (never a live one), in two steps. Without confirm: a preview of what would be saved (exercises matched, weights in kg, the PRs it would set) and nothing is saved. Show it to the user, then call again with the same arguments, the same id and confirm: true to save. The same id again replaces that workout, so retries never duplicate it.',
        inputSchema: {
          id: z
            .uuid()
            .describe('Make one UUID for this workout and reuse it for the confirming call and any retry.'),
          title: rows.fit_workouts.shape.title,
          started_at: instant,
          ended_at: instant,
          local_date: localDate
            .optional()
            .describe('The user’s day it started; defaults to started_at’s day.'),
          notes: z.string().max(4000).optional(),
          routine_id: id.optional(),
          unit,
          exercises: z.array(exerciseInput).min(1).max(30),
          confirm: z.boolean().optional(),
        },
        annotations: change,
      },
      (a) =>
        run(async () => {
          const resolved = await resolve(a.exercises);
          const open = unresolved(resolved);
          const u = await userUnit(a.unit);
          if (open.length > 0) {
            if (a.confirm === true) {
              throw new AppError(
                422,
                'ambiguous_exercise',
                `Resolve these exercises with an exercise_id first: ${open.map((x) => x.given).join(', ')}`,
              );
            }
            return {
              saved: false,
              exercises: resolved,
              note: 'Some exercises are ambiguous or unknown; pick from the candidates (or search_exercises) and pass exercise_id.',
            };
          }
          const body: CreateWorkoutBody = parsed(
            createWorkoutBody,
            {
              id: a.id,
              title: a.title,
              notes: a.notes,
              routine_id: a.routine_id,
              started_at: a.started_at,
              ended_at: a.ended_at,
              // The calendar day as written in started_at's own offset, not the server's timezone.
              local_date: a.local_date ?? a.started_at.slice(0, 10),
              exercises: toKg(a.exercises, resolved, u),
            },
            'invalid_workout',
          );
          if (a.confirm !== true) {
            const preview = await data.previewWorkout(actor, body);
            return {
              saved: false,
              replaces_existing: preview.replaces,
              local_date: body.local_date,
              unit: u,
              exercises: resolved.map((r, i) => ({ ...r, sets: body.exercises[i]!.sets })),
              volume_kg: preview.volume_kg,
              prs: preview.prs,
              note: 'Nothing saved yet. Call again with the same id and confirm: true to save.',
            };
          }
          const { workout, created } = await data.createWorkout(actor, body);
          return {
            saved: true,
            created,
            workout: {
              id: workout.id,
              title: workout.title,
              local_date: workout.local_date,
              volume_kg: workout.volume_kg,
              prs: workout.prs,
            },
          };
        }),
    );
    server.registerTool(
      'update_workout',
      {
        title: 'Change a workout',
        description:
          'Changes a logged workout’s title, notes, times or date; with `exercises`, replaces its exercises and sets. Confirm with the user first.',
        inputSchema: {
          workout_id: id,
          title: rows.fit_workouts.shape.title.optional(),
          notes: z.string().max(4000).nullable().optional(),
          started_at: instant.optional(),
          ended_at: instant.optional(),
          local_date: localDate.optional(),
          unit,
          exercises: z.array(exerciseInput).max(30).optional(),
          confirm,
        },
        annotations: change,
      },
      ({ workout_id, unit: given, exercises, confirm: _confirm, ...meta }) =>
        run(async () => {
          const changes = parsed(
            updateWorkoutBody,
            Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)),
            'invalid_change',
          );
          let body: CreateWorkoutBody['exercises'] | undefined;
          if (exercises) {
            const resolved = await resolve(exercises);
            const open = unresolved(resolved);
            if (open.length > 0) {
              throw new AppError(
                422,
                'ambiguous_exercise',
                `Resolve these exercises with an exercise_id first: ${open.map((x) => x.given).join(', ')}`,
              );
            }
            body = parsed(
              replaceWorkoutExercisesBody.shape.exercises,
              toKg(exercises, resolved, await userUnit(given)),
              'invalid_workout',
            );
          }
          if (!body && Object.keys(changes).length === 0) return data.workout(actor, workout_id);
          // One transaction: a bad change leaves the exercises as they were too.
          return data.editWorkout(actor, workout_id, changes, body);
        }),
    );
    server.registerTool(
      'create_exercise',
      {
        title: 'Create an exercise',
        description:
          'Adds a custom exercise. Check search_exercises first: the catalog has about 900. Confirm with the user first.',
        inputSchema: {
          title: rows.fit_exercises.shape.title,
          type: z.enum(EXERCISE_TYPES),
          equipment: z.enum(EQUIPMENT),
          primary_muscle: z.enum(MUSCLE_GROUPS),
          secondary_muscles: z.array(z.enum(MUSCLE_GROUPS)).max(20).optional(),
          aliases: z.array(z.string().max(200)).max(50).optional(),
          notes: z.string().max(4000).optional(),
          id: z.uuid().optional().describe('Reuse on a retry, so it isn’t created twice.'),
          confirm,
        },
        annotations: add,
      },
      ({ confirm: _confirm, ...b }) => run(async () => (await data.createExercise(actor, b)).exercise),
    );
    server.registerTool(
      'create_routine',
      {
        title: 'Create a routine',
        description:
          'Creates a routine with its exercises and sets (rep ranges, weights in `unit`, progression rules). Sending the same id again replaces it. Confirm with the user first.',
        inputSchema: {
          id: z.uuid().optional().describe('Reuse on a retry, so it isn’t created twice.'),
          title: rows.fit_routines.shape.title,
          folder_id: id.optional(),
          notes: z.string().max(4000).optional(),
          unit,
          exercises: z.array(routineExerciseInput).max(30),
          confirm,
        },
        annotations: add,
      },
      ({ confirm: _confirm, unit: given, exercises, ...b }) =>
        run(async () => {
          const u = await userUnit(given);
          const body = parsed(
            createRoutineBody,
            { ...b, exercises: routineExercisesKg(exercises, u) },
            'invalid_routine',
          );
          return (await data.createRoutine(actor, body)).routine;
        }),
    );
    server.registerTool(
      'update_routine',
      {
        title: 'Change a routine',
        description:
          'Changes a routine’s title, notes or folder; with `exercises`, replaces its exercises and sets. Confirm with the user first.',
        inputSchema: {
          routine_id: id,
          title: rows.fit_routines.shape.title.optional(),
          folder_id: id.nullable().optional(),
          notes: z.string().max(4000).nullable().optional(),
          unit,
          exercises: z.array(routineExerciseInput).max(30).optional(),
          confirm,
        },
        annotations: change,
      },
      ({ routine_id, confirm: _confirm, unit: given, exercises, ...meta }) =>
        run(async () => {
          const changes = Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined));
          if (!exercises) return data.updateRoutine(actor, routine_id, changes);
          const current = await data.routine(actor, routine_id);
          const body = parsed(
            createRoutineBody,
            {
              title: current.title,
              folder_id: current.folder_id,
              notes: current.notes,
              position: current.position,
              ...changes,
              exercises: routineExercisesKg(exercises, await userUnit(given)),
            },
            'invalid_routine',
          );
          return data.replaceRoutine(actor, routine_id, body);
        }),
    );
    server.registerTool(
      'log_body_measurement',
      {
        title: 'Log body measurements',
        description: `Records body measurements for a day; values given replace that day's, others stay. Circumferences (in \`length_unit\`): ${CIRCUMFERENCES.map((c) => c.replace(/_cm$/, '')).join(', ')}. Body weight goes in the macro diary, not here. Confirm with the user first.`,
        inputSchema: {
          date: localDate.optional(),
          length_unit: z.enum(['cm', 'in']).optional(),
          bf_percent: z.number().min(0).max(100).optional(),
          lean_mass: z.number().min(0).max(1000).optional(),
          unit,
          circumferences: z
            .partialRecord(
              z.enum(CIRCUMFERENCES.map((c) => c.replace(/_cm$/, '')) as [string, ...string[]]),
              z.number().min(0).max(1000),
            )
            .optional(),
          confirm,
        },
        annotations: change,
      },
      (a) =>
        run(async () => {
          const date = a.date ?? today();
          // units.ts converts lengths by the mass unit system (lb ↔ inches).
          const lengthSystem = a.length_unit === 'in' ? 'lb' : 'kg';
          const values: Record<string, number> = {};
          for (const [k, v] of Object.entries(a.circumferences ?? {})) {
            if (v !== undefined) values[`${k}_cm`] = displayLengthToCm(v, lengthSystem);
          }
          if (a.bf_percent !== undefined) values.bf_percent = a.bf_percent;
          if (a.lean_mass !== undefined)
            values.lean_mass_kg = displayToKg(a.lean_mass, await userUnit(a.unit));
          if (Object.keys(values).length === 0)
            throw new AppError(400, 'no_values', 'Give at least one value');
          try {
            return await data.updateBodyMeasurement(actor, date, values);
          } catch (err) {
            if (!(err instanceof AppError) || err.code !== 'measurement_not_found') throw err;
            return (await data.putBodyMeasurement(actor, date, values)).measurement;
          }
        }),
    );
    server.registerTool(
      'move_session',
      {
        title: 'Move a scheduled session',
        description:
          'Moves the session planned for from_date to to_date, without changing the schedule. Confirm with the user first.',
        inputSchema: { from_date: localDate, to_date: localDate, confirm },
        annotations: change,
      },
      ({ from_date, to_date }) =>
        run(async () => {
          const body = parsed(createScheduleMoveBody, { from_date, to_date }, 'invalid_move');
          return (await data.createMove(actor, body)).move;
        }),
    );
  }

  // ── Deletes ──

  if (can.destroy) {
    server.registerTool(
      'delete_workout',
      {
        title: 'Delete a workout',
        description:
          'Deletes a workout with its exercises and sets; its PRs go with it. Confirm with the user first.',
        inputSchema: { workout_id: id, confirm },
        annotations: change,
      },
      ({ workout_id }) =>
        run(async () => {
          await data.deleteWorkout(actor, workout_id);
          return { deleted: workout_id };
        }),
    );
  }

  return server;
}

/** Routine exercises for the REST body, weights in kg. */
function routineExercisesKg(exercises: z.infer<typeof routineExerciseInput>[], u: 'kg' | 'lb') {
  return exercises.map(({ sets, ...e }) => ({
    ...e,
    sets: sets.map(({ weight, ...x }) => ({
      ...x,
      type: x.type ?? 'normal',
      weight_kg: weight === undefined ? undefined : displayToKg(weight, u),
    })),
  }));
}

/**
 * MCP over Streamable HTTP at /fitness/mcp, stateless like /macro/mcp: each
 * request gets a fresh server bound to its caller. The tools are thin
 * wrappers over FitnessDataService and FitnessStatsService. A token's
 * fitness:read / fitness:write / fitness:destroy scopes decide which tools it
 * sees, within MCP_ENABLED, MCP_WRITE_ENABLED and MCP_DESTROY_ENABLED; tools
 * the caller can't use aren't listed. Needs FITNESS_ENABLED too.
 */
export const fitnessMcpRoutes: FastifyPluginAsync<{ config: Config }> = async (app, { config }) => {
  if (!config.MCP_ENABLED || !config.FITNESS_ENABLED) return;
  const data = new FitnessDataService(app.deps.db, new FitnessCatalog(app.deps.db, app.deps.catalogMedia));
  const stats = new FitnessStatsService(data);
  mountMcp(app, {
    config,
    paths: [FITNESS_MCP_PATH],
    pathOf: () => FITNESS_MCP_PATH,
    challengeScopes: ['fitness:read', 'fitness:write'],
    build: (auth) => {
      const can = allowed(auth, config);
      if (!can.read && !can.write) {
        throw new AppError(403, 'insufficient_scope', 'This token has no fitness scopes');
      }
      return buildServer(
        data,
        stats,
        { userId: auth.userId, deviceId: auth.deviceId ?? null },
        can,
        config.DEFAULT_TIMEZONE,
      );
    },
  });
};
