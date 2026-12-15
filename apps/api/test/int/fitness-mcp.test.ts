import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, createUser, owner, session, testApp } from './helpers.js';

/** An agent's view: the real MCP client over HTTP, against a listening server. */
async function listening(overrides: Record<string, string> = {}) {
  const app = await testApp(overrides);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as { port: number };
  return { app, url: new URL(`http://127.0.0.1:${port}/fitness/mcp`) };
}

let main: { app: FastifyInstance; url: URL };
let withDelete: { app: FastifyInstance; url: URL };
const clients: Client[] = [];
beforeAll(async () => {
  main = await listening();
  withDelete = await listening({ MCP_DESTROY_ENABLED: 'true' });
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
});

const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const BASE = 'http://localhost:8080';

/** An account, its phone session, and a token for an agent with `scopes`. */
async function account(scopes: string[]) {
  const user = await createUser();
  const phone = bearer((await session(main.app, user, 'Phone')).access_token);
  const t = await main.app.inject({
    method: 'POST',
    url: '/v1/tokens',
    headers: phone,
    payload: { name: 'agent', scopes },
  });
  expect(t.statusCode, t.body).toBe(201);
  return { user, phone, token: t.json<{ token: string }>().token };
}

async function connect(token: string, target = main) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(target.url, {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    const text = res.content[0]?.text ?? '';
    return {
      isError: res.isError === true,
      text,
      json: <T = Record<string, unknown>>() => JSON.parse(text) as T,
    };
  };
  return { client, call };
}

const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name).sort();

const READ_TOOLS = [
  'get_exercise',
  'get_exercise_history',
  'get_records',
  'get_routine',
  'get_training_nutrition',
  'get_training_summary',
  'get_workout',
  'list_gyms',
  'list_routines',
  'list_workouts',
  'plate_math',
  'search_exercises',
  'suggest_next_session',
];
const WRITE_TOOLS = [
  'create_exercise',
  'create_routine',
  'log_body_measurement',
  'log_workout',
  'move_session',
  'update_routine',
  'update_workout',
];

const workoutArgs = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: 'Evening push',
  started_at: '2026-11-02T17:00:00Z',
  ended_at: '2026-11-02T18:00:00Z',
  local_date: '2026-11-02',
  exercises: [
    {
      exercise_id: BENCH,
      sets: [
        { weight: 80, reps: 8 },
        { weight: 80, reps: 7 },
      ],
    },
  ],
  ...over,
});

async function workoutRows(userId: string) {
  const { rows } = await owner.query<{ id: string }>(
    'select id from app.fit_workouts where user_id = $1 and deleted_at is null',
    [userId],
  );
  return rows.map((r) => r.id);
}

describe('fitness MCP: discovery and scopes', () => {
  it('answers 401 with where to sign in, and serves its resource metadata', async () => {
    const res = await main.app.inject({ method: 'POST', url: '/fitness/mcp', payload: {} });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/fitness/mcp", scope="fitness:read fitness:write"`,
    );
    const prm = (await main.app.inject({ url: '/.well-known/oauth-protected-resource/fitness/mcp' })).json();
    expect(prm).toEqual({
      resource: `${BASE}/fitness/mcp`,
      authorization_servers: [BASE],
      scopes_supported: ['fitness:read', 'fitness:write', 'fitness:destroy'],
      bearer_methods_supported: ['header'],
      resource_name: 'MacroTracker Fitness',
    });
    // The macro server's metadata names only its own scopes.
    const macro = (await main.app.inject({ url: '/.well-known/oauth-protected-resource/macro/mcp' })).json();
    expect(macro.scopes_supported).toEqual(['mcp:read', 'mcp:write', 'mcp:destroy']);
    expect((await main.app.inject({ url: '/fitness/mcp' })).statusCode).toBe(405);
  });

  it('is off without FITNESS_ENABLED or MCP_ENABLED', async () => {
    const off: Record<string, string>[] = [{ FITNESS_ENABLED: 'false' }, { MCP_ENABLED: 'false' }];
    for (const flags of off) {
      const app = await testApp(flags);
      expect((await app.inject({ method: 'POST', url: '/fitness/mcp', payload: {} })).statusCode).toBe(404);
      expect(
        (await app.inject({ url: '/.well-known/oauth-protected-resource/fitness/mcp' })).statusCode,
      ).toBe(404);
    }
  });

  it('lists only the tools a token’s fitness scopes and the server allow', async () => {
    const reader = await connect((await account(['fitness:read'])).token);
    expect(await names(reader.client)).toEqual(READ_TOOLS);
    expect(reader.client.getServerVersion()?.name).toBe('macrotracker-fitness');
    expect(reader.client.getInstructions()).toContain('confirm: true');

    const writer = await connect((await account(['fitness:read', 'fitness:write', 'fitness:destroy'])).token);
    // Deleting is off on this server even for a token that may.
    expect(await names(writer.client)).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
    const deleter = await connect(
      (await account(['fitness:read', 'fitness:write', 'fitness:destroy'])).token,
      withDelete,
    );
    expect(await names(deleter.client)).toContain('delete_workout');

    // The diary's scopes don't open the fitness server, nor fitness scopes the diary's.
    const macroToken = (await account(['mcp:read', 'mcp:write'])).token;
    const denied = await main.app.inject({
      method: 'POST',
      url: '/fitness/mcp',
      headers: { ...bearer(macroToken), accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('insufficient_scope');
    const fitnessToken = (await account(['fitness:read'])).token;
    const macro = await main.app.inject({
      method: 'POST',
      url: '/macro/mcp',
      headers: { ...bearer(fitnessToken), accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    expect(macro.statusCode).toBe(403);
  });
});

describe('fitness MCP tools', () => {
  it('log_workout previews without saving, then saves once per id', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const id = randomUUID();

    // A first workout to beat.
    const first = await call('log_workout', {
      ...workoutArgs(randomUUID(), {
        started_at: '2026-10-30T17:00:00Z',
        ended_at: '2026-10-30T18:00:00Z',
        local_date: '2026-10-30',
      }),
      confirm: true,
    });
    expect(first.isError, first.text).toBe(false);

    const heavier = workoutArgs(id, {
      unit: 'lb',
      exercises: [
        {
          name: 'barbell bench press medium grip',
          sets: [
            { weight: 185, reps: 8 },
            { type: 'warmup', weight: 45, reps: 10 },
          ],
        },
      ],
    });
    const preview = await call('log_workout', heavier);
    expect(preview.isError, preview.text).toBe(false);
    const p = preview.json<{
      saved: boolean;
      replaces_existing: boolean;
      exercises: { match: string; exercise: { id: string }; sets: { weight_kg: number }[] }[];
      prs: { kind: string }[];
    }>();
    expect(p.saved).toBe(false);
    expect(p.replaces_existing).toBe(false);
    expect(p.exercises[0]!.exercise.id).toBe(BENCH);
    expect(p.exercises[0]!.sets[0]!.weight_kg).toBeCloseTo(185 / 2.20462, 6);
    expect(p.prs.map((x) => x.kind)).toContain('heaviest');
    expect(await workoutRows(a.user.id)).toHaveLength(1);

    const saved = await call('log_workout', { ...heavier, confirm: true });
    expect(saved.json()).toMatchObject({ saved: true, created: true, workout: { id } });
    // A retry with the same id replaces it: still one.
    const retry = await call('log_workout', { ...heavier, confirm: true });
    expect(retry.json()).toMatchObject({ saved: true, created: false });
    expect((await workoutRows(a.user.id)).filter((x) => x === id)).toHaveLength(1);
    expect(await workoutRows(a.user.id)).toHaveLength(2);
    // Now the preview says it would replace it.
    expect((await call('log_workout', heavier)).json()).toMatchObject({ replaces_existing: true });

    const got = (await call('get_workout', { workout_id: id })).json<{
      prs: unknown[];
      exercises: unknown[];
    }>();
    expect(got.prs.length).toBeGreaterThan(0);
    const feed = (await call('list_workouts', {})).json<{ workouts: { id: string }[] }>();
    expect(feed.workouts.map((w) => w.id)).toContain(id);
  });

  it('flags ambiguous exercise names and won’t save them', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const args = workoutArgs(randomUUID(), {
      exercises: [{ name: 'press', sets: [{ weight: 40, reps: 10 }] }],
    });
    const preview = (await call('log_workout', args)).json<{
      saved: boolean;
      exercises: { match: string; candidates: unknown[] }[];
    }>();
    expect(preview.saved).toBe(false);
    expect(preview.exercises[0]!.match).toBe('ambiguous');
    expect(preview.exercises[0]!.candidates.length).toBeGreaterThan(1);
    const refused = await call('log_workout', { ...args, confirm: true });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('ambiguous_exercise');
    expect(await workoutRows(a.user.id)).toEqual([]);
    const unknown = await call('get_workout', { workout_id: randomUUID() });
    expect(unknown).toMatchObject({ isError: true });
    expect(unknown.text).toContain('workout_not_found');
  });

  it('changes need confirm: true; deletes need the server and the scope', async () => {
    const a = await account(['fitness:read', 'fitness:write', 'fitness:destroy']);
    const { call } = await connect(a.token, withDelete);
    const id = randomUUID();
    await call('log_workout', { ...workoutArgs(id), confirm: true });

    expect((await call('update_workout', { workout_id: id, title: 'Renamed' })).isError).toBe(true);
    const renamed = await call('update_workout', {
      workout_id: id,
      title: 'Renamed',
      exercises: [{ exercise_id: BENCH, sets: [{ weight: 82.5, reps: 8 }] }],
      confirm: true,
    });
    expect(renamed.json()).toMatchObject({
      title: 'Renamed',
      exercises: [{ sets: [{ weight_kg: 82.5, reps: 8 }] }],
    });

    expect((await call('delete_workout', { workout_id: id })).isError).toBe(true);
    expect(await workoutRows(a.user.id)).toEqual([id]);
    expect((await call('delete_workout', { workout_id: id, confirm: true })).json()).toEqual({ deleted: id });
    expect(await workoutRows(a.user.id)).toEqual([]);

    expect(
      (await call('log_body_measurement', { date: '2026-11-02', circumferences: { waist: 32 } })).isError,
    ).toBe(true);
    const body = await call('log_body_measurement', {
      date: '2026-11-02',
      length_unit: 'in',
      circumferences: { waist: 32 },
      bf_percent: 18,
      confirm: true,
    });
    expect(body.json<{ waist_cm: number }>().waist_cm).toBeCloseTo(81.28, 6);
    // A later call for the day keeps what it doesn't give.
    const more = await call('log_body_measurement', {
      date: '2026-11-02',
      circumferences: { neck: 40 },
      confirm: true,
    });
    expect(more.json()).toMatchObject({ neck_cm: 40, bf_percent: 18 });
  });

  it('creates routines, suggests the scheduled session with targets, and moves it', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const routine = await call('create_routine', {
      title: 'Push',
      unit: 'kg',
      exercises: [
        {
          exercise_id: BENCH,
          progression: {
            rule: 'linear',
            increment: 2.5,
            increment_unit: 'kg',
            stall_limit: 3,
            deload_percent: 10,
          },
          sets: [
            { reps_min: 8, reps_max: 8 },
            { reps_min: 8, reps_max: 8 },
          ],
        },
      ],
      confirm: true,
    });
    expect(routine.isError, routine.text).toBe(false);
    const routineId = routine.json<{ id: string }>().id;
    expect((await call('create_routine', { title: 'x', exercises: [] })).isError).toBe(true);
    await call('log_workout', {
      ...workoutArgs(randomUUID(), {
        routine_id: routineId,
        exercises: [
          {
            exercise_id: BENCH,
            sets: [
              { weight: 80, reps: 8 },
              { weight: 80, reps: 8 },
            ],
          },
        ],
      }),
      confirm: true,
    });

    // No schedule yet: nothing suggested unless a routine is named.
    expect((await call('suggest_next_session', { today: '2026-12-08' })).json()).toMatchObject({
      next: null,
      plan: null,
    });
    const named = (await call('suggest_next_session', { routine_id: routineId })).json<{
      plan: { exercises: { sets: { weight_kg: number; reason: string }[] }[] };
    }>();
    expect(named.plan.exercises[0]!.sets[0]).toMatchObject({
      weight_kg: 82.5,
      reason: '+2.5 kg: hit 2×8 last time',
    });

    await main.app.inject({
      method: 'PUT',
      url: '/fitness/v1/schedule',
      headers: a.phone,
      payload: { mode: 'weekly', slots: [{ slot: 3, routine_id: routineId }] },
    });
    const next = (await call('suggest_next_session', { today: '2026-12-08' })).json<{
      next: { date: string; routine_title: string };
      plan: { unit: string; exercises: { sets: { weight: number; reason: string }[] }[] };
    }>();
    expect(next.next).toMatchObject({ date: '2026-12-09', routine_title: 'Push' });
    expect(next.plan.exercises[0]!.sets[0]).toMatchObject({
      weight: 82.5,
      reason: '+2.5 kg: hit 2×8 last time',
    });

    expect((await call('move_session', { from_date: '2026-12-09', to_date: '2026-12-10' })).isError).toBe(
      true,
    );
    await call('move_session', { from_date: '2026-12-09', to_date: '2026-12-10', confirm: true });
    expect((await call('suggest_next_session', { today: '2026-12-08' })).json()).toMatchObject({
      next: { date: '2026-12-10', moved_from: '2026-12-09' },
    });

    // Plate math: no active gym yet, then a lb gym made active over REST.
    expect((await call('plate_math', { weight: 100 })).isError).toBe(true);
    const gym = await main.app.inject({
      method: 'POST',
      url: '/fitness/v1/gyms',
      headers: a.phone,
      payload: {
        name: 'Garage',
        unit: 'lb',
        bars: [{ name: 'Bar', weight: 45 }],
        plates: [{ weight: 45, unit: 'lb', count: 4 }],
        active: true,
      },
    });
    expect(gym.statusCode, gym.body).toBe(201);
    expect((await call('list_gyms')).json()).toMatchObject({ gyms: [{ name: 'Garage' }] });
    expect((await call('plate_math', { weight: 225, exercise_id: BENCH })).json()).toMatchObject({
      unit: 'lb',
      load: { total: 225, exact: true, text: '45 + 2×(45, 45)' },
    });

    const updated = await call('update_routine', { routine_id: routineId, title: 'Push A', confirm: true });
    expect(updated.json()).toMatchObject({ title: 'Push A', exercises: [{ exercise_id: BENCH }] });
    const list = (await call('list_routines')).json<{ routines: { id: string }[] }>();
    expect(list.routines.map((r) => r.id)).toEqual([routineId]);
  });

  it('update_workout keeps ids, snapshots, targets and completion times it isn’t given', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const id = randomUUID();
    const [ex1, ex2, s1, s2, s3] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const made = await main.app.inject({
      method: 'POST',
      url: '/fitness/v1/workouts',
      headers: a.phone,
      payload: {
        id,
        title: 'Push',
        started_at: '2026-11-02T17:00:00Z',
        ended_at: '2026-11-02T18:00:00Z',
        local_date: '2026-11-02',
        exercises: [
          {
            id: ex1,
            exercise_id: BENCH,
            exercise_title: 'Bench (as logged)',
            substituted_for: 'Standing_Military_Press',
            sets: [
              {
                id: s1,
                type: 'normal',
                weight_kg: 80,
                reps: 8,
                custom_metric: 3,
                completed_at: '2026-11-02T17:10:00.000Z',
                target_weight_kg: 80,
                target_reps: 8,
                target_reason: '+2.5 kg: hit 2×8 last time',
              },
              {
                id: s2,
                type: 'normal',
                weight_kg: 80,
                reps: 7,
                completed_at: '2026-11-02T17:15:00.000Z',
                target_weight_kg: 80,
                target_reps: 8,
                target_reason: '+2.5 kg: hit 2×8 last time',
              },
            ],
          },
          {
            id: ex2,
            exercise_id: 'Barbell_Squat',
            sets: [
              {
                id: s3,
                type: 'normal',
                weight_kg: 100,
                reps: 5,
                target_reps: 5,
                target_reason: 'Routine target',
              },
            ],
          },
        ],
      },
    });
    expect(made.statusCode, made.body).toBe(201);

    // Positions for the bench, the squat by id given after it; a fix to one weight.
    const res = await call('update_workout', {
      workout_id: id,
      unit: 'kg',
      exercises: [
        {
          exercise_id: BENCH,
          sets: [
            { weight: 80, reps: 8 },
            { weight: 80, reps: 8 },
          ],
        },
        { id: ex2, exercise_id: 'Barbell_Squat', sets: [{ id: s3, weight: 102.5, reps: 5 }] },
      ],
      confirm: true,
    });
    expect(res.isError, res.text).toBe(false);
    const { rows: exRows } = await owner.query<{
      id: string;
      exercise_title: string;
      substituted_for: string | null;
    }>(
      `select id, exercise_title, substituted_for from app.fit_workout_exercises
       where user_id = $1 and workout_id = $2 and deleted_at is null order by position`,
      [a.user.id, id],
    );
    expect(exRows).toEqual([
      { id: ex1, exercise_title: 'Bench (as logged)', substituted_for: 'Standing_Military_Press' },
      { id: ex2, exercise_title: expect.any(String), substituted_for: null },
    ]);
    const { rows: setRows } = await owner.query(
      `select s.id, s.weight_kg::float8 as weight_kg, s.reps, s.custom_metric::float8 as custom_metric,
              s.completed_at, s.target_weight_kg::float8 as target_weight_kg, s.target_reps, s.target_reason
       from app.fit_workout_sets s join app.fit_workout_exercises e on e.user_id = s.user_id and e.id = s.workout_exercise_id
       where s.user_id = $1 and e.workout_id = $2 and s.deleted_at is null order by e.position, s.position`,
      [a.user.id, id],
    );
    expect(setRows).toEqual([
      {
        id: s1,
        weight_kg: 80,
        reps: 8,
        custom_metric: 3,
        completed_at: '2026-11-02T17:10:00.000Z',
        target_weight_kg: 80,
        target_reps: 8,
        target_reason: '+2.5 kg: hit 2×8 last time',
      },
      {
        id: s2,
        weight_kg: 80,
        reps: 8,
        custom_metric: null,
        completed_at: '2026-11-02T17:15:00.000Z',
        target_weight_kg: 80,
        target_reps: 8,
        target_reason: '+2.5 kg: hit 2×8 last time',
      },
      {
        id: s3,
        weight_kg: 102.5,
        reps: 5,
        custom_metric: null,
        completed_at: null,
        target_weight_kg: null,
        target_reps: 5,
        target_reason: 'Routine target',
      },
    ]);

    // A different exercise in the bench's place starts fresh.
    const swapped = await call('update_workout', {
      workout_id: id,
      exercises: [{ exercise_id: 'Barbell_Squat', sets: [{ weight: 60, reps: 10 }] }],
      confirm: true,
    });
    const after = swapped.json<{
      exercises: { id: string; sets: { id: string; target_reps: number | null }[] }[];
    }>();
    expect(after.exercises).toHaveLength(1);
    expect(after.exercises[0]!.id).not.toBe(ex1);
    expect(after.exercises[0]!.sets[0]!.target_reps).toBeNull();
  });

  it('update_workout changes nothing when part of the change is bad', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const id = randomUUID();
    await call('log_workout', { ...workoutArgs(id), confirm: true });
    const before = (await call('get_workout', { workout_id: id })).json();
    const bad = await call('update_workout', {
      workout_id: id,
      ended_at: '2026-11-02T16:00:00Z',
      exercises: [{ exercise_id: BENCH, sets: [{ weight: 100, reps: 1 }] }],
      confirm: true,
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('ended_at is before started_at');
    const worse = await call('update_workout', {
      workout_id: id,
      started_at: '2026-11-02T19:00:00Z',
      ended_at: '2026-11-02T18:00:00Z',
      confirm: true,
    });
    expect(worse.isError).toBe(true);
    expect((await call('get_workout', { workout_id: id })).json()).toEqual(before);
  });

  it('log_workout dates a workout by started_at’s own offset', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const { local_date: _ld, ...args } = workoutArgs(randomUUID(), {
      // 2026-11-03T03:30Z in UTC, but the user's evening of the 2nd.
      started_at: '2026-11-02T19:30:00-08:00',
      ended_at: '2026-11-02T20:30:00-08:00',
    });
    const saved = await call('log_workout', { ...args, confirm: true });
    expect(saved.json()).toMatchObject({ saved: true, workout: { local_date: '2026-11-02' } });
  });

  it('bounds move_session and suggest_next_session dates like the REST API', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    const far = await call('move_session', { from_date: '0001-01-01', to_date: '2026-12-10', confirm: true });
    expect(far.isError).toBe(true);
    expect(far.text).toContain('invalid_move');
    const same = await call('move_session', {
      from_date: '2026-12-10',
      to_date: '2026-12-10',
      confirm: true,
    });
    expect(same.isError).toBe(true);
    expect(same.text).toContain('same day');
    const next = await call('suggest_next_session', { today: '9999-12-31' });
    expect(next.isError).toBe(true);
    expect(next.text).toContain('invalid_query');
  });

  it('reads history, records, the summary and training nutrition', async () => {
    const a = await account(['fitness:read', 'fitness:write']);
    const { call } = await connect(a.token);
    await call('log_workout', { ...workoutArgs(randomUUID()), confirm: true });
    const history = (await call('get_exercise_history', { exercise_id: BENCH })).json<{
      sessions: unknown[];
    }>();
    expect(history.sessions).toHaveLength(1);
    const records = (await call('get_records', { exercise_id: BENCH })).json<{ sessions: number }>();
    expect(records.sessions).toBe(1);
    expect((await call('get_records')).json<{ exercises: unknown[] }>().exercises).toHaveLength(1);
    const summary = (await call('get_training_summary', { today: '2026-11-05', weeks: 2 })).json<{
      totals: { workouts: number };
    }>();
    expect(summary.totals.workouts).toBe(1);
    const nutrition = (await call('get_training_nutrition', { today: '2026-11-05', weeks: 2 })).json<{
      nutrition: { training_days: { days: number } };
      by_week: unknown[];
    }>();
    expect(nutrition.nutrition.training_days.days).toBe(0);
    expect(nutrition.by_week).toHaveLength(2);
    const found = (await call('search_exercises', { query: 'bench press', limit: 5 })).json<{
      exercises: { id: string }[];
    }>();
    expect(found.exercises.map((x) => x.id)).toContain(BENCH);
    const custom = await call('create_exercise', {
      title: 'Landmine Press',
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'shoulders',
      confirm: true,
    });
    expect(custom.json()).toMatchObject({ title: 'Landmine Press', is_custom: true });
  });
});
