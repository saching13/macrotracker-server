import {
  bodyMeasurement,
  bodyMeasurementList,
  bodyMeasurementQuery,
  errorBody,
  fitnessDateParam,
  putBodyMeasurementBody,
  updateBodyMeasurementBody,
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

export function bodyRoutes(app: FitnessApp, { data }: FitnessRouteDeps) {
  const guard = fitnessGuards(app);
  const tags = ['fitness body'];
  const onePerDate =
    'One measurement per date. Sync can’t promise that (two offline phones may each add one), so a date with ' +
    'several shows its most recently changed one, and writing a date here folds the others into it.';

  app.get(
    '/body-measurements',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Body measurements, oldest first',
        description: `\`from\` and \`to\` are local dates (inclusive). ${onePerDate} Body weight is in the macro weights.`,
        security,
        querystring: bodyMeasurementQuery,
        response: { 200: bodyMeasurementList, 400: errorBody, ...errors },
      },
    },
    async (req) => ({
      measurements: await data.bodyMeasurements(actorOf(req), req.query.from, req.query.to),
    }),
  );

  app.get(
    '/body-measurements/:date',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'A day’s body measurement',
        description: onePerDate,
        security,
        params: fitnessDateParam,
        response: { 200: bodyMeasurement, 404: errorBody, ...errors },
      },
    },
    async (req) => data.bodyMeasurement(actorOf(req), req.params.date),
  );

  app.put(
    '/body-measurements/:date',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Set a day’s body measurement',
        description: `Creates it (201) or replaces it (200); values left out are cleared. ${onePerDate}`,
        security,
        params: fitnessDateParam,
        body: putBodyMeasurementBody,
        response: { 200: bodyMeasurement, 201: bodyMeasurement, 400: errorBody, 409: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { measurement, created } = await data.putBodyMeasurement(actorOf(req), req.params.date, req.body);
      return reply.status(created ? 201 : 200).send(measurement);
    },
  );

  app.patch(
    '/body-measurements/:date',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Change some of a day’s body measurements',
        description: 'Only the values given change; null clears one.',
        security,
        params: fitnessDateParam,
        body: updateBodyMeasurementBody,
        response: { 200: bodyMeasurement, 400: errorBody, 404: errorBody, ...errors },
      },
    },
    async (req) => data.updateBodyMeasurement(actorOf(req), req.params.date, req.body),
  );

  app.delete(
    '/body-measurements/:date',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Delete a day’s body measurement',
        security,
        params: fitnessDateParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteBodyMeasurement(actorOf(req), req.params.date);
      return reply.status(204).send();
    },
  );
}
