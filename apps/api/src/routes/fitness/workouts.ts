import {
  createWorkoutBody,
  errorBody,
  fitnessIdParam,
  replaceWorkoutExercisesBody,
  updateWorkoutBody,
  workout,
  workoutFeed,
  workoutQuery,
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

export function workoutRoutes(app: FitnessApp, { data }: FitnessRouteDeps) {
  const guard = fitnessGuards(app);
  const tags = ['fitness workouts'];
  const previous =
    'Each set carries `previous`: the same set (counted per set type, so warm-ups line up with warm-ups) ' +
    'from the last completed workout before this one that has the exercise. `prs` lists the records the ' +
    'workout set against every earlier workout (by start), derived on each read, so it is also what a save ' +
    'returns: log a workout and its new PRs come back.';

  app.get(
    '/workouts',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The workout feed, newest first',
        description:
          'Ordered by local date, then start, newest first. `from` and `to` are local dates (inclusive). ' +
          'Pages follow `next_cursor`. Each card has its volume (load × reps over working sets) and how many ' +
          'records it set.',
        security,
        querystring: workoutQuery,
        response: { 200: workoutFeed, 400: errorBody, ...errors },
      },
    },
    async (req) => data.workouts(actorOf(req), req.query),
  );

  app.post(
    '/workouts',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Log a workout, with its exercises and sets',
        description:
          'Positions follow the order of the arrays; `exercise_title` is snapshotted from the exercise when ' +
          'left out. The id is yours to make: sending the same id again replaces that workout (200), ' +
          'exercises and sets included, so a retry never duplicates it. Without `gym_id`, a replace keeps ' +
          'the workout’s gym, a new live workout (no `ended_at`) is at the active gym, and one logged after ' +
          'the fact is at none. ' +
          previous,
        security,
        body: createWorkoutBody,
        response: { 200: workout, 201: workout, 400: errorBody, 409: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { workout: out, created } = await data.createWorkout(actorOf(req), req.body);
      return reply.status(created ? 201 : 200).send(out);
    },
  );

  app.get(
    '/workouts/:id',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'A workout with its exercises and sets',
        description: previous,
        security,
        params: fitnessIdParam,
        response: { 200: workout, 404: errorBody, ...errors },
      },
    },
    async (req) => data.workout(actorOf(req), req.params.id),
  );

  app.put(
    '/workouts/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Replace a workout’s exercises and sets',
        description:
          'The workout’s title, times and notes stay. Exercises and sets it no longer lists are deleted; ones ' +
          'listed by id are kept and changed. ' +
          previous,
        security,
        params: fitnessIdParam,
        body: replaceWorkoutExercisesBody,
        response: { 200: workout, 400: errorBody, 404: errorBody, 409: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.replaceWorkoutExercises(actorOf(req), req.params.id, req.body),
  );

  app.patch(
    '/workouts/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Change a workout’s title, notes, times or date',
        security,
        params: fitnessIdParam,
        body: updateWorkoutBody,
        response: { 200: workout, 400: errorBody, 404: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.updateWorkout(actorOf(req), req.params.id, req.body),
  );

  app.delete(
    '/workouts/:id',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Delete a workout with its exercises and sets',
        security,
        params: fitnessIdParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteWorkout(actorOf(req), req.params.id);
      return reply.status(204).send();
    },
  );
}
