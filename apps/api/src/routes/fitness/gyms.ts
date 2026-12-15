import {
  createGymBody,
  errorBody,
  fitnessIdParam,
  gym,
  gymList,
  plateMath,
  platesQuery,
  putGymBody,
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

/** Gyms and plate math (F7). */
export function gymRoutes(app: FitnessApp, { data }: FitnessRouteDeps) {
  const guard = fitnessGuards(app);
  const tags = ['fitness gyms'];

  app.get(
    '/gyms',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'The account’s gyms and the active one',
        description:
          'Each gym’s bars, plates (with counts), dumbbells, kettlebells and machine stacks, in the gym’s unit. ' +
          '`active_gym_id` is the gym targets round to (settings `active_gym_id`), or null.',
        security,
        response: { 200: gymList, ...errors },
      },
    },
    async (req) => data.gyms(actorOf(req)),
  );

  app.post(
    '/gyms',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Add a gym',
        description:
          'Weights are in the gym’s `unit`, except plates, which carry their own (kg change plates in a lb gym). ' +
          'Plates load in pairs: `count` is how many the gym has. The first bar is the default; a bar or ' +
          'machine listing an exercise in `exercise_ids` is used for it. A dumbbell run is `min`–`max` by ' +
          '`step` (one weight: `min = max`). `active: true` makes it the active gym. Sending an existing id ' +
          'again replaces that gym (200).',
        security,
        body: createGymBody,
        response: { 200: gym, 201: gym, 400: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { gym: out, created } = await data.saveGym(actorOf(req), req.body.id, req.body, false);
      return reply.status(created ? 201 : 200).send(out);
    },
  );

  app.get(
    '/gyms/:id',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'One gym',
        security,
        params: fitnessIdParam,
        response: { 200: gym, 404: errorBody, ...errors },
      },
    },
    async (req) => data.gym(actorOf(req), req.params.id),
  );

  app.put(
    '/gyms/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Replace a gym',
        description:
          'Replaces every field. `active: true` makes it the active gym; `false` stops it being the active one.',
        security,
        params: fitnessIdParam,
        body: putGymBody,
        response: { 200: gym, 400: errorBody, 404: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => (await data.saveGym(actorOf(req), req.params.id, req.body, true)).gym,
  );

  app.delete(
    '/gyms/:id',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Delete a gym',
        description:
          'When it was the active gym, no gym is (targets round to the rounding step). Workouts keep its id.',
        security,
        params: fitnessIdParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteGym(actorOf(req), req.params.id);
      return reply.status(204).send();
    },
  );

  app.get(
    '/plates',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Plate math',
        description:
          'How a gym (the active one unless `gym_id` is given; 422 `no_active_gym` without one) loads `weight`: ' +
          'the closest load under `policy` (`nearest`, `down` or `up`) and how it’s made (bar and plates per ' +
          'side, the dumbbell, the machine’s pin and add-ons), plus the closest lighter and heavier loads. ' +
          '`exercise_id` gives the equipment and any bar or machine listed for it; otherwise `equipment` ' +
          '(barbell by default). `load` is null when the gym has nothing for it (bands, body weight, a machine ' +
          'no machine lists). Weights come back in the gym’s unit, and as `weight_kg`.',
        security,
        querystring: platesQuery,
        response: { 200: plateMath, 400: errorBody, 404: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.plateMath(actorOf(req), req.query),
  );
}
