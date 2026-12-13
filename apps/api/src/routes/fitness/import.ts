import {
  csvImportBody,
  errorBody,
  hevyImportBody,
  importCommitBody,
  importJob,
  importJobParam,
  importMappingsBody,
  type ImportSource,
} from '@macrotracker/shared';
import type { FastifyRequest } from 'fastify';
import { audit } from '../../services/audit.js';
import type { ImportService } from '../../services/fitness-import/index.js';
import { actorOf, errors, fitnessAuth, security, type FitnessApp } from './common.js';

export interface ImportRouteDeps {
  imports: ImportService;
  /** The most a CSV upload may be (IMPORT_MAX_BYTES). */
  bodyLimit: number;
}

export function importRoutes(app: FitnessApp, { imports, bodyLimit }: ImportRouteDeps) {
  const auth = fitnessAuth(app);
  const tags = ['fitness import'];
  const auditFor = (req: FastifyRequest) => (event: string, details: Record<string, unknown>) =>
    audit(app.deps.db, req, { event, userId: actorOf(req).userId, details });
  const review =
    'Nothing is written until `POST import/{job}/commit`. The preview lists each exercise the import found and ' +
    'the library exercise it matched (by title or alias, ignoring case, punctuation, word order, plurals and ' +
    'abbreviations such as “DB”), or none: an unmatched exercise becomes a new custom exercise unless mapped. ' +
    'Ids are derived from the source’s own (UUIDv5), so importing the same history again updates what the last ' +
    'import wrote and never duplicates it. Jobs expire after 7 days.';

  app.post(
    '/import/hevy',
    {
      preHandler: auth,
      schema: {
        tags,
        summary: 'Import from Hevy’s API (Hevy Pro)',
        description:
          'Starts reading the account’s Hevy exercise templates, routine folders, routines, workouts and body ' +
          'measurements (10 per page, with a pause between requests) and returns the job, `fetching`; poll ' +
          '`GET import/{job}` until it’s `ready` (or `failed`). The API key is used for this import only: it is ' +
          'never stored or logged. Body weight goes to the macro weights, where a date that already has a ' +
          'weigh-in keeps it. ' +
          review,
        security,
        body: hevyImportBody,
        response: { 202: importJob, 400: errorBody, 409: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const job = await imports.startHevy(actorOf(req), req.body, auditFor(req));
      return reply.status(202).send(job);
    },
  );

  const csvRoute = (path: string, source: Exclude<ImportSource, 'hevy'>, what: string, columns: string) =>
    app.post(
      path,
      {
        preHandler: auth,
        bodyLimit,
        schema: {
          tags,
          summary: `Import a ${what} CSV export`,
          description:
            `The export file’s text as \`csv\` (JSON). Columns are found by name: ${columns}. Local times are ` +
            `read in \`timezone\` (default: the server’s). Returns the job, \`ready\`, with its preview. ${review}`,
          security,
          body: csvImportBody,
          response: { 201: importJob, 400: errorBody, 413: errorBody, 422: errorBody, ...errors },
        },
      },
      async (req, reply) => {
        const job = await imports.stageCsv(actorOf(req), source, req.body, auditFor(req));
        return reply.status(201).send(job);
      },
    );
  csvRoute(
    '/import/hevy-csv',
    'hevy_csv',
    'Hevy',
    'title, start_time, end_time, description, exercise_title, superset_id, exercise_notes, set_index, set_type, ' +
      'weight_kg (or weight_lbs), reps, distance_km (or distance_miles, distance_meters), duration_seconds, rpe; ' +
      'plus, from this server’s own CSV export, rir, custom_metric, local_date and the ids (routine_id, ' +
      'workout_id, workout_exercise_id, ' +
      'exercise_id, set_id), so re-importing an export updates the same rows',
  );
  csvRoute(
    '/import/strong',
    'strong',
    'Strong',
    'Date, Workout Name, Duration (or Workout Duration), Exercise Name, Set Order (1, 2, … or W, D, F; rest ' +
      'timer rows are skipped), Weight, Weight Unit, Reps, Distance, Distance Unit, Seconds, Notes, Workout Notes, ' +
      'RPE; comma or semicolon separated. Without the unit columns, `weight_unit` and `distance_unit` say them',
  );
  csvRoute(
    '/import/fitnotes',
    'fitnotes',
    'FitNotes',
    'Date, Exercise, Category, Weight (kgs) or Weight (lbs), Reps, Distance, Distance Unit, Time, Comment. ' +
      'Each date becomes one workout titled “FitNotes”, starting at noon',
  );

  app.get(
    '/import/:job',
    {
      preHandler: auth,
      schema: {
        tags,
        summary: 'An import: its status, preview and progress',
        security,
        params: importJobParam,
        response: { 200: importJob, 404: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', 'no-store');
      return imports.get(actorOf(req), req.params.job);
    },
  );

  app.post(
    '/import/:job/mappings',
    {
      preHandler: auth,
      schema: {
        tags,
        summary: 'Map import exercises to library exercises',
        description:
          'Each mapping names an exercise of the preview by `key` and the library exercise (catalog or your own) ' +
          'it is, or `null` to make it a new custom exercise. Matched exercises can be remapped too. On commit, ' +
          'the import’s name for a mapped exercise is saved as an alias, so the next import matches it by itself.',
        security,
        params: importJobParam,
        body: importMappingsBody,
        response: { 200: importJob, 404: errorBody, 409: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req) => imports.setMappings(actorOf(req), req.params.job, req.body.mappings),
  );

  app.post(
    '/import/:job/commit',
    {
      preHandler: auth,
      schema: {
        tags,
        summary: 'Write the reviewed import',
        description:
          'Writes in the background, in small batches (each one transaction under the account’s sync lock, so ' +
          'phones pick the rows up on their next pull); poll `GET import/{job}` until it’s `committed`. Any ' +
          '`mappings` given are applied first. Committing again (after a failure, or a change of mappings) ' +
          'rewrites the same rows: ids are derived, so nothing duplicates. Workouts and routines the import wrote ' +
          'are replaced as the source has them, so edits made here since the last import are overwritten. Body ' +
          'measurements and weigh-ins never replace ones the account already has for that date.',
        security,
        params: importJobParam,
        body: importCommitBody,
        response: { 202: importJob, 404: errorBody, 409: errorBody, 422: errorBody, ...errors },
      },
    },
    async (req, reply) => {
      const job = await imports.commit(actorOf(req), req.params.job, req.body.mappings, auditFor(req));
      return reply.status(202).send(job);
    },
  );
}
