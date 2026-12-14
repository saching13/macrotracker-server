import {
  createScheduleMoveBody,
  errorBody,
  fitnessIdParam,
  fitnessSettings,
  putScheduleBody,
  scheduleMove,
  scheduleNext,
  scheduleNextQuery,
  scheduleView,
  startRoutineBody,
  updateFitnessSettingsBody,
  workout,
} from '@macrotracker/shared';
import { z } from 'zod';
import {
  actorOf,
  errors,
  fitnessGuards,
  security,
  type FitnessApp,
  type FitnessRouteDeps,
} from './common.js';

/** Planning (F5): settings and modules, the schedule and its moves, and starting a routine. */
export function planRoutes(app: FitnessApp, { data }: FitnessRouteDeps) {
  const guard = fitnessGuards(app);

  // ── Settings ──

  app.get(
    '/settings',
    {
      preHandler: guard.read,
      schema: {
        tags: ['fitness settings'],
        summary: 'Fitness settings and modules',
        description:
          'Units, the weight rounding step, the default warm-up scheme and rest time, the body-weight goal range, ' +
          'and `modules`: areas of the app switched on or off (every known module is listed; on unless switched ' +
          'off). An account that never saved settings gets the defaults.',
        security,
        response: { 200: fitnessSettings, ...errors },
      },
    },
    async (req) => data.settings(actorOf(req)),
  );

  app.patch(
    '/settings',
    {
      preHandler: guard.write,
      schema: {
        tags: ['fitness settings'],
        summary: 'Change fitness settings',
        description:
          'Changes the fields given (null clears a nullable one). `modules` merges: the modules named change, the ' +
          'rest stay as they are.',
        security,
        body: updateFitnessSettingsBody,
        response: { 200: fitnessSettings, 400: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.updateSettings(actorOf(req), req.body),
  );

  // ── Schedule ──

  const tags = ['fitness schedule'];

  app.get(
    '/schedule',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The active schedule and its moves',
        security,
        response: { 200: scheduleView, ...errors },
      },
    },
    async (req) => data.schedule(actorOf(req)),
  );

  app.put(
    '/schedule',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Set the active schedule (weekly or rotation)',
        description:
          'Weekly: each slot is an ISO weekday (1 = Monday … 7 = Sunday) with its routine. Rotation: slots are ' +
          'the order (0, 1, …), one per day, and a slot with no routine is a rest day; the next session is the ' +
          'routine after the last one done. Routines must be the account’s (422 `routine_not_found`). Any other ' +
          'schedule stops being active; moves stay.',
        security,
        body: putScheduleBody,
        response: { 200: scheduleView, 400: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.putSchedule(actorOf(req), req.body),
  );

  app.get(
    '/schedule/next',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The next scheduled session',
        description:
          'From `today` (the caller’s local date): weekly, the first day with a routine not yet done that day; ' +
          'rotation, the first routine after the last one done, due as many days after it as slots were stepped. ' +
          'Moves apply. A slot whose routine was deleted is a rest day.',
        security,
        querystring: scheduleNextQuery,
        response: { 200: scheduleNext, 400: errorBody, ...errors },
      },
    },
    async (req) => ({ next: await data.nextSession(actorOf(req), req.query.today) }),
  );

  app.post(
    '/schedule/moves',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Move one session to another day',
        description:
          'Moves the session planned for `from_date` to `to_date` without changing the plan. Sending the same id ' +
          'again replaces that move (200). The latest move for a day wins.',
        security,
        body: createScheduleMoveBody,
        response: { 200: scheduleMove, 201: scheduleMove, 400: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { move, created } = await data.createMove(actorOf(req), req.body);
      return reply.status(created ? 201 : 200).send(move);
    },
  );

  app.delete(
    '/schedule/moves/:id',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Undo a move',
        security,
        params: fitnessIdParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteMove(actorOf(req), req.params.id);
      return reply.status(204).send();
    },
  );

  // ── Starting a routine ──

  app.post(
    '/routines/:id/start',
    {
      preHandler: guard.write,
      schema: {
        tags: ['fitness routines'],
        summary: 'Start a workout from a routine',
        description:
          'A new live workout (no `ended_at`) with the routine’s exercises and sets. Each set is empty, with a ' +
          'target (`target_weight_kg`, `target_reps`) and its reason (`target_reason`) from the progression ' +
          'engine: the routine exercise’s rule, its recent sessions, and the account’s units and rounding step. ' +
          'Each set also carries `previous`. The id is the client’s: starting again with it returns that workout ' +
          'as it now is (200), never a second one; an id held by a workout of another routine is 409 ' +
          '`id_conflict`. The mobile app normally plans sessions offline with the same engine; this is the ' +
          'online fallback.',
        security,
        params: fitnessIdParam,
        body: startRoutineBody,
        response: {
          200: workout,
          201: workout,
          400: errorBody,
          404: errorBody,
          409: errorBody,
          422: errorBody,
          ...errors,
        },
      },
    },
    async (req, reply) => {
      const { workout: out, created } = await data.startRoutine(actorOf(req), req.params.id, req.body);
      return reply.status(created ? 201 : 200).send(out);
    },
  );
}
