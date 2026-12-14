import {
  createRoutineBody,
  createRoutineFolderBody,
  errorBody,
  fitnessIdParam,
  replaceRoutineBody,
  routine,
  routineFolder,
  routineFolderList,
  routineList,
  updateRoutineBody,
  updateRoutineFolderBody,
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

export function routineRoutes(app: FitnessApp, { data }: FitnessRouteDeps) {
  const guard = fitnessGuards(app);
  const tags = ['fitness routines'];

  // ── Folders ──

  app.get(
    '/routine-folders',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Routine folders, in order',
        security,
        response: { 200: routineFolderList, ...errors },
      },
    },
    async (req) => ({ folders: await data.folders(actorOf(req)) }),
  );

  app.post(
    '/routine-folders',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Create a routine folder',
        description:
          'Sending the same id again replaces that folder (200), so a retry is safe. Without a position it goes last.',
        security,
        body: createRoutineFolderBody,
        response: { 200: routineFolder, 201: routineFolder, 400: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { folder, created } = await data.createFolder(actorOf(req), req.body);
      return reply.status(created ? 201 : 200).send(folder);
    },
  );

  app.get(
    '/routine-folders/:id',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'A routine folder',
        security,
        params: fitnessIdParam,
        response: { 200: routineFolder, 404: errorBody, ...errors },
      },
    },
    async (req) => data.folder(actorOf(req), req.params.id),
  );

  app.patch(
    '/routine-folders/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Rename or move a routine folder',
        security,
        params: fitnessIdParam,
        body: updateRoutineFolderBody,
        response: { 200: routineFolder, 400: errorBody, 404: errorBody, ...errors },
      },
    },
    async (req) => data.updateFolder(actorOf(req), req.params.id, req.body),
  );

  app.delete(
    '/routine-folders/:id',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Delete a routine folder',
        description: 'Its routines stay, outside any folder.',
        security,
        params: fitnessIdParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteFolder(actorOf(req), req.params.id);
      return reply.status(204).send();
    },
  );

  // ── Routines ──

  app.get(
    '/routines',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'Routines with their exercises and sets',
        security,
        response: { 200: routineList, ...errors },
      },
    },
    async (req) => ({ routines: await data.routines(actorOf(req)) }),
  );

  app.post(
    '/routines',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Create a routine, with its exercises and sets',
        description:
          'Positions follow the order of the arrays. Sending the same id again replaces the whole routine ' +
          '(200): exercises and sets it no longer lists are deleted, so a retry never duplicates them.',
        security,
        body: createRoutineBody,
        response: { 200: routine, 201: routine, 400: errorBody, 409: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const { routine: out, created } = await data.createRoutine(actorOf(req), req.body);
      return reply.status(created ? 201 : 200).send(out);
    },
  );

  app.get(
    '/routines/:id',
    {
      preHandler: guard.read,
      schema: {
        tags,
        summary: 'A routine with its exercises and sets',
        security,
        params: fitnessIdParam,
        response: { 200: routine, 404: errorBody, ...errors },
      },
    },
    async (req) => data.routine(actorOf(req), req.params.id),
  );

  app.put(
    '/routines/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Replace a routine, its exercises and sets included',
        description:
          'Exercises and sets it no longer lists are deleted; ones listed by id are kept and changed.',
        security,
        params: fitnessIdParam,
        body: replaceRoutineBody,
        response: { 200: routine, 400: errorBody, 404: errorBody, 409: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.replaceRoutine(actorOf(req), req.params.id, req.body),
  );

  app.patch(
    '/routines/:id',
    {
      preHandler: guard.write,
      schema: {
        tags,
        summary: 'Change a routine’s title, notes, folder or position',
        security,
        params: fitnessIdParam,
        body: updateRoutineBody,
        response: { 200: routine, 400: errorBody, 404: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => data.updateRoutine(actorOf(req), req.params.id, req.body),
  );

  app.delete(
    '/routines/:id',
    {
      preHandler: guard.destroy,
      schema: {
        tags,
        summary: 'Delete a routine with its exercises and sets',
        description: 'Workouts done from it are kept.',
        security,
        params: fitnessIdParam,
        response: { 204: z.undefined(), 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      await data.deleteRoutine(actorOf(req), req.params.id);
      return reply.status(204).send();
    },
  );
}
