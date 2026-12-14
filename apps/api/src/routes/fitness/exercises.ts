import {
  createExerciseBody,
  errorBody,
  exerciseList,
  exerciseQuery,
  fitExercise,
  fitnessIdParam,
  updateExerciseBody,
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

export function exerciseRoutes(app: FitnessApp, { data }: FitnessRouteDeps) {
  const guard = fitnessGuards(app);
  const tags = ['fitness exercises'];

  app.get(
    '/exercises',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Search the exercise library',
        description:
          'The shared catalog and your custom exercises, merged; your overrides of catalog exercises (pinned ' +
          'note, warm-ups, archived, …) applied. `q` matches every word against the title or an alias. Best ' +
          'matches first (title starts with the query, then title, then alias), then by title. Archived ' +
          'exercises are left out unless `archived=true`.',
        security,
        querystring: exerciseQuery,
        response: { 200: exerciseList, 400: errorBody, ...errors },
      },
    },
    async (req) => ({ exercises: await data.exercises(actorOf(req), req.query) }),
  );

  app.post(
    '/exercises',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Create a custom exercise',
        description:
          'The id is yours to make (a UUID). Sending the same id again replaces that exercise (200) instead of ' +
          'adding another, so a retry is safe.',
        security,
        body: createExerciseBody,
        response: { 200: fitExercise, 201: fitExercise, 400: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { exercise, created } = await data.createExercise(actorOf(req), req.body);
      return reply.status(created ? 201 : 200).send(exercise);
    },
  );

  app.get(
    '/exercises/:id',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'An exercise (catalog or custom; archived ones too)',
        security,
        params: fitnessIdParam,
        response: { 200: fitExercise, 404: errorBody, ...errors },
      },
    },
    async (req) => data.exercise(actorOf(req), req.params.id),
  );

  app.patch(
    '/exercises/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Change an exercise',
        description:
          'For a custom exercise, changes it. For a catalog exercise, saves your override of it (the catalog ' +
          'stays as it is for everyone else); `archived: false` brings an archived exercise back.',
        security,
        params: fitnessIdParam,
        body: updateExerciseBody,
        response: { 200: fitExercise, 400: errorBody, 404: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.updateExercise(actorOf(req), req.params.id, req.body),
  );

  app.delete(
    '/exercises/:id',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Archive an exercise',
        description:
          'Hides it from the library. Workouts and routines that use it keep it, and its history stays.',
        security,
        params: fitnessIdParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteExercise(actorOf(req), req.params.id);
      return reply.status(204).send();
    },
  );
}
