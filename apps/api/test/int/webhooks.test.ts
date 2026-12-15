import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FITNESS_SYNC, MACRO_SYNC, webhookPayload, type WebhookPayload } from '@macrotracker/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { DataService } from '../../src/services/data.js';
import { FitnessCatalog } from '../../src/services/fitness-catalog.js';
import { FitnessDataService } from '../../src/services/fitness-data.js';
import {
  RETRY_DELAYS_MS,
  verifySignature,
  WebhookService,
  webhookKey,
  type WebhookOptions,
} from '../../src/services/webhooks.js';
import { fitSampleRow } from '../fixtures/fitness-rows.js';
import { sampleRow } from '../fixtures/sync-rows.js';
import { bearer, createUser, owner, session, testApp, testConfig, type TestUser } from './helpers.js';

/**
 * Webhooks end to end: a real receiver on this container's network address
 * (a private address, which WEBHOOK_ALLOW_PRIVATE allows by default; loopback
 * never is), events from every write path, and the worker run by hand on a
 * fake clock.
 */

const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';

interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** The receiver: records every request; `respond` picks the status per path (200 by default). */
const received: Received[] = [];
const respond = new Map<string, number | 'hang'>();
const receiver = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const path = req.url ?? '/';
    received.push({ path, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    const status = respond.get(path) ?? 200;
    if (status === 'hang') return; // Never answers.
    res.writeHead(status).end('ok');
  });
});

/** This container's address on the compose network (private, not loopback). */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('no non-loopback IPv4 address');
}

let base: string;
let app: FastifyInstance;
let fitness: FitnessDataService;
let key: Buffer;

beforeAll(async () => {
  await new Promise<void>((resolve) => receiver.listen(0, '0.0.0.0', resolve));
  base = `http://${lanAddress()}:${(receiver.address() as { port: number }).port}`;
  app = await testApp();
  fitness = new FitnessDataService(app.deps.db, new FitnessCatalog(app.deps.db));
  key = webhookKey(app.deps.config.JWT_SECRET);
});
afterAll(async () => {
  receiver.closeAllConnections();
  await new Promise((resolve) => receiver.close(resolve));
});

/** A worker on a clock the test moves. */
function worker(opts: Partial<WebhookOptions> = {}) {
  const clock = { now: new Date(Date.now() + 60_000) };
  const service = new WebhookService(app.deps.db, fitness, {
    key,
    allowPrivate: true,
    clock: () => clock.now,
    ...opts,
  });
  return {
    service,
    clock,
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    run: () => service.runOnce(),
  };
}

async function account(user?: TestUser) {
  const u = user ?? (await createUser());
  const headers = bearer((await session(app, u)).access_token);
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  return { user: u, headers, call };
}

type Account = Awaited<ReturnType<typeof account>>;

/** Adds a hook at a fresh receiver path; returns it with its secret and path. */
async function hook(a: Account, events: string[], path = `/${randomUUID()}`) {
  const res = await a.call('POST', '/v1/webhooks', { url: `${base}${path}`, events, description: 'test' });
  expect(res.statusCode, res.body).toBe(201);
  const body = res.json<{ id: string; secret: string; url: string }>();
  return { ...body, path };
}

const at = (path: string) => received.filter((r) => r.path === path);
const payloads = (path: string) => at(path).map((r) => JSON.parse(r.body) as WebhookPayload);

/** A finished workout over REST (`kg` on one bench set). */
async function restWorkout(a: Account, kg: number, date: string, over: Record<string, unknown> = {}) {
  const id = randomUUID();
  const res = await a.call('POST', '/fitness/v1/workouts', {
    id,
    title: `Bench ${kg}`,
    started_at: `${date}T17:00:00Z`,
    ended_at: `${date}T18:00:00Z`,
    local_date: date,
    exercises: [{ exercise_id: BENCH, sets: [{ type: 'normal', weight_kg: kg, reps: 5 }] }],
    ...over,
  });
  expect(res.statusCode, res.body).toBe(201);
  return id;
}

async function eventRows(userId: string) {
  const { rows } = await owner.query<{ type: string; subject_id: string }>(
    'select type, subject_id from app.webhook_events where user_id = $1 order by created_at',
    [userId],
  );
  return rows;
}

function push(
  a: Account,
  domain: 'macro' | 'fitness',
  table: string,
  row: Record<string, unknown>,
  op = 'insert',
) {
  return a.call('POST', `/${domain}/v1/sync/push`, {
    schema_version: domain === 'macro' ? MACRO_SYNC.schema.max : FITNESS_SYNC.schema.max,
    client_now: new Date().toISOString(),
    changes: [{ change_id: randomUUID(), table, id: row.id, op, changed_at: new Date().toISOString(), row }],
  });
}

describe('webhook subscriptions', () => {
  it('adds a hook, shows its secret once and keeps it encrypted', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged', 'pr.set', 'weight.logged']);
    expect(h.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    const list = (await a.call('GET', '/v1/webhooks')).json<Record<string, unknown>[]>();
    expect(list).toEqual([
      expect.objectContaining({
        id: h.id,
        url: `${base}${h.path}`,
        description: 'test',
        events: ['weight.logged', 'pr.set'],
        active: true,
        disabled_reason: null,
        consecutive_failures: 0,
        last_delivery: null,
      }),
    ]);
    expect(list[0]).not.toHaveProperty('secret');
    const { rows } = await owner.query<{ secret_enc: string }>(
      'select secret_enc from app.webhooks where id = $1',
      [h.id],
    );
    expect(rows[0]!.secret_enc).toMatch(/^v1\./);
    expect(rows[0]!.secret_enc).not.toContain(h.secret.slice(6, 26));

    const audit = await owner.query<{ event: string; details: Record<string, unknown> }>(
      "select event, details from app.audit_events where user_id = $1 and event like 'webhook.%'",
      [a.user.id],
    );
    expect(audit.rows).toEqual([
      {
        event: 'webhook.created',
        details: expect.objectContaining({ webhook_id: h.id, host: new URL(base).host }),
      },
    ]);
  });

  it('changes, turns off, rotates and deletes, auditing each', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    const patched = await a.call('PATCH', `/v1/webhooks/${h.id}`, { events: ['pr.set'], active: false });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(patched.json()).toMatchObject({ events: ['pr.set'], active: false });
    expect((await a.call('PATCH', `/v1/webhooks/${h.id}`, {})).statusCode).toBe(400);

    const rotated = await a.call('POST', `/v1/webhooks/${h.id}/rotate-secret`);
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json().secret).not.toBe(h.secret);

    expect((await a.call('DELETE', `/v1/webhooks/${h.id}`)).statusCode).toBe(204);
    expect((await a.call('DELETE', `/v1/webhooks/${h.id}`)).statusCode).toBe(404);
    expect((await a.call('GET', '/v1/webhooks')).json()).toEqual([]);
    const audit = await owner.query<{ event: string }>(
      "select event from app.audit_events where user_id = $1 and event like 'webhook.%' order by id",
      [a.user.id],
    );
    expect(audit.rows.map((r) => r.event)).toEqual([
      'webhook.created',
      'webhook.updated',
      'webhook.secret_rotated',
      'webhook.deleted',
    ]);
  });

  it("keeps accounts' hooks apart", async () => {
    const a = await account();
    const b = await account();
    const h = await hook(a, ['weight.logged']);
    expect((await b.call('GET', '/v1/webhooks')).json()).toEqual([]);
    for (const [method, url] of [
      ['PATCH', `/v1/webhooks/${h.id}`],
      ['DELETE', `/v1/webhooks/${h.id}`],
      ['POST', `/v1/webhooks/${h.id}/rotate-secret`],
      ['POST', `/v1/webhooks/${h.id}/test`],
      ['GET', `/v1/webhooks/${h.id}/deliveries`],
    ] as const) {
      const res = await b.call(method, url, method === 'PATCH' ? { active: false } : undefined);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    expect(at(h.path)).toEqual([]);
  });

  it('is session-only: access tokens get 403', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    const t = await a.call('POST', '/v1/tokens', {
      name: 'agent',
      scopes: ['mcp:read', 'mcp:write', 'fitness:read', 'fitness:write'],
    });
    const pat = bearer(t.json<{ token: string }>().token);
    for (const [method, url] of [
      ['GET', '/v1/webhooks'],
      ['POST', '/v1/webhooks'],
      ['PATCH', `/v1/webhooks/${h.id}`],
      ['DELETE', `/v1/webhooks/${h.id}`],
      ['POST', `/v1/webhooks/${h.id}/rotate-secret`],
      ['POST', `/v1/webhooks/${h.id}/test`],
      ['GET', `/v1/webhooks/${h.id}/deliveries`],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: pat,
        ...(method === 'POST' && url === '/v1/webhooks'
          ? { payload: { url: `${base}/x`, events: ['pr.set'] } }
          : method === 'PATCH'
            ? { payload: { active: false } }
            : {}),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json().error.code).toBe('session_required');
    }
    expect((await app.inject({ url: '/v1/webhooks' })).statusCode).toBe(401);
  });

  it('refuses loopback, link-local and metadata targets, and private ones when told to', async () => {
    const a = await account();
    for (const url of [
      'http://127.0.0.1:8080/hook',
      'http://localhost/hook',
      'http://[::1]/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://0.0.0.0/',
    ]) {
      const res = await a.call('POST', '/v1/webhooks', { url, events: ['pr.set'] });
      expect(res.statusCode, url).toBe(400);
      expect(res.json().error.code, url).toBe('webhook_url_blocked');
    }
    for (const url of ['ftp://example.com/x', 'http://user:pw@10.0.0.1/', 'not a url']) {
      const res = await a.call('POST', '/v1/webhooks', { url, events: ['pr.set'] });
      expect(res.statusCode, url).toBe(400);
    }
    const unresolvable = await a.call('POST', '/v1/webhooks', {
      url: 'https://nope.invalid/',
      events: ['pr.set'],
    });
    expect(unresolvable.json().error.code).toBe('webhook_url_unresolvable');
    // A tailnet address is fine by default.
    expect(
      (await a.call('POST', '/v1/webhooks', { url: 'http://100.70.1.2:9000/', events: ['pr.set'] }))
        .statusCode,
    ).toBe(201);

    const strict = await testApp({ WEBHOOK_ALLOW_PRIVATE: 'false' });
    const s = bearer((await session(strict, a.user)).access_token);
    for (const url of ['http://10.1.2.3/', 'http://100.70.1.2:9000/', `${base}/x`]) {
      const res = await strict.inject({
        method: 'POST',
        url: '/v1/webhooks',
        headers: s,
        payload: { url, events: ['pr.set'] },
      });
      expect(res.statusCode, url).toBe(400);
      expect(res.json().error.code).toBe('webhook_url_blocked');
    }
  });

  it('has no routes with WEBHOOKS_ENABLED=false', async () => {
    const off = await testApp({ WEBHOOKS_ENABLED: 'false' });
    const u = await createUser();
    const res = await off.inject({
      url: '/v1/webhooks',
      headers: bearer((await session(off, u)).access_token),
    });
    expect(res.statusCode).toBe(404);
  });

  it('goes with the account', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await owner.query('delete from app.app_users where user_id = $1', [a.user.id]);
    for (const table of ['webhooks', 'webhook_events', 'webhook_deliveries']) {
      const { rowCount } = await owner.query(`select 1 from app.${table} where user_id = $1`, [a.user.id]);
      expect(rowCount, table).toBe(0);
    }
    expect(h.id).toBeTruthy();
  });
});

describe('signed deliveries', () => {
  it('sends a test event signed per Standard Webhooks, and the new secret after a rotation', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    const res = await a.call('POST', `/v1/webhooks/${h.id}/test`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'succeeded',
      attempts: 1,
      response_status: 200,
      error: null,
      event_type: 'webhook.test',
    });

    const [got] = at(h.path);
    expect(got!.headers['content-type']).toBe('application/json');
    const headers = got!.headers as Record<string, string>;
    expect(headers['webhook-id']).toBe(res.json().event_id);
    expect(headers['webhook-signature']).toMatch(/^v1,[A-Za-z0-9+/]{43}=$/);
    expect(verifySignature(h.secret, headers as never, got!.body)).toBe(true);
    const body = webhookPayload.parse(JSON.parse(got!.body));
    expect(body).toMatchObject({
      id: headers['webhook-id'],
      type: 'webhook.test',
      data: { webhook_id: h.id },
    });

    const { secret } = (await a.call('POST', `/v1/webhooks/${h.id}/rotate-secret`)).json<{
      secret: string;
    }>();
    await a.call('POST', `/v1/webhooks/${h.id}/test`);
    const second = at(h.path)[1]!;
    expect(verifySignature(secret, second.headers as never, second.body)).toBe(true);
    expect(verifySignature(h.secret, second.headers as never, second.body)).toBe(false);

    const hooks = (await a.call('GET', '/v1/webhooks')).json<{ last_delivery: unknown }[]>();
    expect(hooks[0]!.last_delivery).toMatchObject({ status: 'succeeded', response_status: 200 });
    const deliveries = (await a.call('GET', `/v1/webhooks/${h.id}/deliveries`)).json<unknown[]>();
    expect(deliveries).toHaveLength(2);
  });

  it('records a test that fails without retrying it', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    respond.set(h.path, 503);
    const res = await a.call('POST', `/v1/webhooks/${h.id}/test`);
    expect(res.json()).toMatchObject({
      status: 'failed',
      attempts: 1,
      response_status: 503,
      error: 'http_503',
      next_attempt_at: null,
    });
    expect((await a.call('GET', '/v1/webhooks')).json()[0]).toMatchObject({
      consecutive_failures: 0,
      active: true,
    });
  });
});

describe('events', () => {
  it('weight.logged from REST, MCP and a phone push; not for unchanged re-pushes, deletes or imports', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    const w = worker();

    const rest = await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80.5 });
    expect(rest.statusCode, rest.body).toBe(201);
    const restId = rest.json<{ id: string }>().id;

    // MCP: a real agent with a token.
    const t = await a.call('POST', '/v1/tokens', { name: 'agent', scopes: ['mcp:read', 'mcp:write'] });
    const listening = await testApp();
    await listening.listen({ host: '127.0.0.1', port: 0 });
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${(listening.server.address() as { port: number }).port}/macro/mcp`),
        { requestInit: { headers: { authorization: `Bearer ${t.json<{ token: string }>().token}` } } },
      ),
    );
    const mcp = (await client.callTool({
      name: 'log_weight',
      arguments: { weight: 180, unit: 'lb', date: '2026-12-02' },
    })) as {
      isError?: boolean;
    };
    expect(mcp.isError).not.toBe(true);
    await client.close();

    const phoneRow = sampleRow('weight_entries', { local_date: '2026-12-03', weight_kg: 79.9 });
    expect((await push(a, 'macro', 'weight_entries', phoneRow)).statusCode).toBe(200);
    // Same values again (a re-sync): nothing new.
    expect((await push(a, 'macro', 'weight_entries', phoneRow, 'update')).statusCode).toBe(200);
    // A delete: nothing.
    await a.call('DELETE', `/macro/v1/weights/${restId}`);
    // An import of old weigh-ins: nothing.
    await new DataService(app.deps.db).importWeights({ userId: a.user.id, deviceId: null }, [
      { id: randomUUID(), date: '2020-01-01', weight_kg: 90 },
    ]);
    // A bootstrap (an app's first upload of what it had): nothing.
    const boot = await a.call('POST', '/macro/v1/sync/bootstrap', {
      schema_version: MACRO_SYNC.schema.max,
      rows: [{ table: 'weight_entries', row: sampleRow('weight_entries', { local_date: '2019-01-01' }) }],
    });
    expect(boot.statusCode, boot.body).toBe(200);

    expect((await eventRows(a.user.id)).map((e) => e.type)).toEqual([
      'weight.logged',
      'weight.logged',
      'weight.logged',
    ]);
    await w.run();
    const got = payloads(h.path);
    // The REST weigh-in was deleted before the worker built it: it's dropped.
    expect(got.map((p) => p.type)).toEqual(['weight.logged', 'weight.logged']);
    const weights = got.map((p) => (p.type === 'weight.logged' ? p.data.weight : null));
    expect(weights.sort((x, y) => x!.date.localeCompare(y!.date))).toEqual([
      expect.objectContaining({ date: '2026-12-02', weight_kg: expect.closeTo(81.65, 1), source: 'manual' }),
      { id: phoneRow.id, date: '2026-12-03', weight_kg: expect.closeTo(79.9, 4), source: 'manual' },
    ]);
    for (const r of at(h.path)) {
      expect(verifySignature(h.secret, r.headers as never, r.body, w.clock.now)).toBe(true);
    }
    // A second run sends nothing new.
    await w.run();
    expect(at(h.path)).toHaveLength(2);
  });

  it('workout.finished and pr.set from REST, with the shared PR computation', async () => {
    const a = await account();
    const finished = await hook(a, ['workout.finished']);
    const prs = await hook(a, ['pr.set']);
    const w = worker();

    await restWorkout(a, 60, '2026-11-01');
    const heavier = await restWorkout(a, 100, '2026-11-08');
    // A live workout isn't finished...
    const live = await restWorkout(a, 50, '2026-11-09', { ended_at: null });
    await w.run();
    expect(payloads(finished.path).map((p) => p.type)).toEqual(['workout.finished', 'workout.finished']);
    const finishedIds = () =>
      payloads(finished.path).map((p) => (p.type === 'workout.finished' ? p.data.workout.id : null));

    const heavy = payloads(finished.path).find(
      (p) => p.type === 'workout.finished' && p.data.workout.id === heavier,
    )!;
    const expected = (await a.call('GET', `/fitness/v1/workouts/${heavier}`)).json();
    expect(heavy.data).toEqual({ workout: expected });

    const prEvents = payloads(prs.path);
    expect(prEvents.map((p) => p.type)).toEqual(['pr.set']);
    const pr = prEvents[0]!;
    if (pr.type !== 'pr.set') throw new Error('not a pr.set');
    expect(pr.data).toMatchObject({ workout_id: heavier, title: 'Bench 100', local_date: '2026-11-08' });
    expect(pr.data.records).toEqual(expected.prs);
    expect(pr.data.records.length).toBeGreaterThan(0);
    expect(pr.id).not.toBe(heavy.id);

    // ...until it gets an end; finishing it again (an edit) sends nothing more.
    expect(
      (await a.call('PATCH', `/fitness/v1/workouts/${live}`, { ended_at: '2026-11-09T18:00:00Z' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await a.call('PATCH', `/fitness/v1/workouts/${live}`, { ended_at: '2026-11-09T18:30:00Z' }))
        .statusCode,
    ).toBe(200);
    w.advance(60_000);
    await w.run();
    expect(finishedIds()).toHaveLength(3);
    expect(finishedIds()[2]).toBe(live);
  });

  it('workout.finished from a phone push and MCP, once per workout; not from a bootstrap', async () => {
    const a = await account();
    const h = await hook(a, ['workout.finished', 'pr.set']);
    const w = worker();

    const row = fitSampleRow('fit_workouts', { routine_id: null, ended_at: null });
    expect((await push(a, 'fitness', 'fit_workouts', row)).statusCode).toBe(200);
    expect(await eventRows(a.user.id)).toEqual([]);
    const done = { ...row, ended_at: '2026-10-30T07:35:12.250Z' };
    expect((await push(a, 'fitness', 'fit_workouts', done, 'update')).statusCode).toBe(200);
    // Another device reports the same finish: still once.
    expect(
      (await push(a, 'fitness', 'fit_workouts', { ...done, ended_at: '2026-10-30T07:40:00.000Z' }, 'update'))
        .statusCode,
    ).toBe(200);
    expect(await eventRows(a.user.id)).toEqual([{ type: 'workout.finished', subject_id: row.id }]);

    const boot = await a.call('POST', '/fitness/v1/sync/bootstrap', {
      schema_version: FITNESS_SYNC.schema.max,
      rows: [{ table: 'fit_workouts', row: fitSampleRow('fit_workouts', { routine_id: null }) }],
    });
    expect(boot.statusCode, boot.body).toBe(200);
    expect(await eventRows(a.user.id)).toHaveLength(1);

    // An agent logs one.
    const t = await a.call('POST', '/v1/tokens', {
      name: 'agent',
      scopes: ['fitness:read', 'fitness:write'],
    });
    const listening = await testApp();
    await listening.listen({ host: '127.0.0.1', port: 0 });
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${(listening.server.address() as { port: number }).port}/fitness/mcp`),
        { requestInit: { headers: { authorization: `Bearer ${t.json<{ token: string }>().token}` } } },
      ),
    );
    const mcpId = randomUUID();
    const res = (await client.callTool({
      name: 'log_workout',
      arguments: {
        id: mcpId,
        title: 'Agent push',
        started_at: '2026-11-02T17:00:00Z',
        ended_at: '2026-11-02T18:00:00Z',
        local_date: '2026-11-02',
        exercises: [{ exercise_id: BENCH, sets: [{ weight: 80, reps: 8 }] }],
        confirm: true,
      },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(res.isError, res.content[0]?.text).not.toBe(true);
    await client.close();

    expect((await eventRows(a.user.id)).map((e) => e.subject_id)).toEqual([row.id, mcpId]);
    await w.run();
    const ids = payloads(h.path).flatMap((p) => (p.type === 'workout.finished' ? [p.data.workout.id] : []));
    expect(ids.sort()).toEqual([row.id as string, mcpId].sort());
  });

  it('records nothing for accounts without a hook for the event, or with the hook off', async () => {
    const none = await account();
    await none.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await restWorkout(none, 60, '2026-11-01');
    expect(await eventRows(none.user.id)).toEqual([]);

    const other = await account();
    await hook(other, ['pr.set']);
    await other.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    expect(await eventRows(other.user.id)).toEqual([]);

    const off = await account();
    const h = await hook(off, ['weight.logged']);
    await off.call('PATCH', `/v1/webhooks/${h.id}`, { active: false });
    await off.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    expect(await eventRows(off.user.id)).toEqual([]);
  });

  it('waits for the upload to settle before building an event', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    const w = worker();
    w.clock.now = new Date(Date.now() + 1000);
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await w.run();
    expect(at(h.path)).toEqual([]);
    w.advance(20_000);
    await w.run();
    expect(at(h.path)).toHaveLength(1);
  });
});

describe('retries', () => {
  it('backs off over about a day with the same id, then fails for good', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    respond.set(h.path, 500);
    const w = worker();
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await w.run();
    expect(at(h.path)).toHaveLength(1);

    for (const [i, delay] of RETRY_DELAYS_MS.entries()) {
      w.advance(delay - 1000);
      await w.run();
      expect(at(h.path), `before retry ${i + 1}`).toHaveLength(i + 1);
      w.advance(1000);
      await w.run();
      expect(at(h.path), `retry ${i + 1}`).toHaveLength(i + 2);
    }
    expect(RETRY_DELAYS_MS.reduce((x, y) => x + y, 0) / 3600_000).toBeCloseTo(24.2, 1);
    w.advance(48 * 3600_000);
    await w.run();
    expect(at(h.path)).toHaveLength(8);
    expect(new Set(at(h.path).map((r) => r.headers['webhook-id'])).size).toBe(1);
    // Each attempt is signed afresh with its own timestamp.
    expect(new Set(at(h.path).map((r) => r.headers['webhook-timestamp'])).size).toBe(8);

    const [d] = (await a.call('GET', `/v1/webhooks/${h.id}/deliveries`)).json<Record<string, unknown>[]>();
    expect(d).toMatchObject({
      status: 'failed',
      attempts: 8,
      response_status: 500,
      error: 'http_500',
      next_attempt_at: null,
    });
    expect((await a.call('GET', '/v1/webhooks')).json()[0]).toMatchObject({
      active: true,
      consecutive_failures: 1,
      last_delivery: { status: 'failed', response_status: 500 },
    });
  });

  it('succeeds on a retry and resets the failure count', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    await owner.query('update app.webhooks set consecutive_failures = 2 where id = $1', [h.id]);
    respond.set(h.path, 502);
    const w = worker();
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await w.run();
    respond.set(h.path, 204);
    w.advance(RETRY_DELAYS_MS[0]!);
    await w.run();
    expect(at(h.path)).toHaveLength(2);
    const [d] = (await a.call('GET', `/v1/webhooks/${h.id}/deliveries`)).json<Record<string, unknown>[]>();
    expect(d).toMatchObject({ status: 'succeeded', attempts: 2, response_status: 204, error: null });
    expect((await a.call('GET', '/v1/webhooks')).json()[0]).toMatchObject({ consecutive_failures: 0 });
  });

  it('turns a hook off after deliveries keep failing, and back on by hand', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    respond.set(h.path, 404);
    const w = worker({ retryDelaysMs: [1000], disableAfter: 2 });
    for (const date of ['2026-12-01', '2026-12-02', '2026-12-03']) {
      await a.call('POST', '/macro/v1/weights', { date, weight_kg: 80 });
    }
    await w.run();
    expect(at(h.path)).toHaveLength(3);
    w.advance(1000);
    await w.run();
    // Two deliveries failed for good and turned the hook off; the third, queued behind them, failed with it.
    expect(at(h.path)).toHaveLength(5);
    const off = (await a.call('GET', '/v1/webhooks')).json()[0];
    expect(off).toMatchObject({ active: false, disabled_reason: 'failing', consecutive_failures: 2 });
    const deliveries = (await a.call('GET', `/v1/webhooks/${h.id}/deliveries`)).json<
      Record<string, unknown>[]
    >();
    expect(deliveries.map((d) => [d.status, d.attempts, d.error]).sort()).toEqual([
      ['failed', 1, 'webhook_disabled'],
      ['failed', 2, 'http_404'],
      ['failed', 2, 'http_404'],
    ]);
    // Off: new weigh-ins raise nothing, and nothing more is sent.
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-04', weight_kg: 80 });
    w.advance(3600_000);
    await w.run();
    expect(at(h.path)).toHaveLength(5);
    const audit = await owner.query<{ event: string; details: Record<string, unknown> }>(
      "select event, details from app.audit_events where user_id = $1 and event = 'webhook.disabled'",
      [a.user.id],
    );
    expect(audit.rows).toEqual([
      {
        event: 'webhook.disabled',
        details: expect.objectContaining({ webhook_id: h.id, reason: 'failing' }),
      },
    ]);

    const on = await a.call('PATCH', `/v1/webhooks/${h.id}`, { active: true });
    expect(on.json()).toMatchObject({ active: true, disabled_reason: null, consecutive_failures: 0 });
  });

  it('times out a receiver that never answers', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    respond.set(h.path, 'hang');
    const w = worker({ timeoutMs: 500 });
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await w.run();
    const [d] = (await a.call('GET', `/v1/webhooks/${h.id}/deliveries`)).json<Record<string, unknown>[]>();
    expect(d).toMatchObject({ status: 'pending', attempts: 1, response_status: null, error: 'timeout' });
    // Don't leave a retry for other tests' workers to wait on.
    await a.call('DELETE', `/v1/webhooks/${h.id}`);
  });
});

describe('delivery-time address checks', () => {
  it('refuses a hook whose address became loopback or metadata after it was saved', async () => {
    const a = await account();
    const port = (receiver.address() as { port: number }).port;
    for (const url of [
      `http://127.0.0.1:${port}/x`,
      `http://localhost:${port}/x`,
      'http://169.254.169.254/latest',
    ]) {
      const h = await hook(a, ['weight.logged']);
      // As if DNS or the row changed after the check at save time.
      await owner.query('update app.webhooks set url = $2 where id = $1', [h.id, url]);
      const res = await a.call('POST', `/v1/webhooks/${h.id}/test`);
      expect(res.json(), url).toMatchObject({
        status: 'failed',
        response_status: null,
        error: 'blocked_address',
      });
    }
    expect(received.filter((r) => r.path === '/x')).toEqual([]);
  });

  it('refuses private addresses at delivery when WEBHOOK_ALLOW_PRIVATE=false', async () => {
    const a = await account();
    const h = await hook(a, ['weight.logged']);
    const w = worker({ allowPrivate: false });
    await a.call('POST', '/macro/v1/weights', { date: '2026-12-01', weight_kg: 80 });
    await w.run();
    expect(at(h.path)).toEqual([]);
    const [d] = (await a.call('GET', `/v1/webhooks/${h.id}/deliveries`)).json<Record<string, unknown>[]>();
    expect(d).toMatchObject({ error: 'blocked_address' });
  });
});

describe('secrets and bodies stay out of the logs', () => {
  it('logs delivery outcomes without the secret, the URL or the body', async () => {
    const lines: string[] = [];
    const logged = await buildApp({
      config: testConfig({ LOG_LEVEL: 'trace' }),
      logStream: { write: (line: string) => void lines.push(line) },
    });
    try {
      const u = await createUser();
      const headers = bearer((await session(logged, u)).access_token);
      const path = `/${randomUUID()}?token=receiver-token-123`;
      const created = await logged.inject({
        method: 'POST',
        url: '/v1/webhooks',
        headers,
        payload: { url: `${base}${path}`, events: ['weight.logged'] },
      });
      expect(created.statusCode, created.body).toBe(201);
      const { id, secret } = created.json<{ id: string; secret: string }>();
      await logged.inject({ method: 'POST', url: `/v1/webhooks/${id}/test`, headers });
      await logged.inject({ method: 'POST', url: `/v1/webhooks/${id}/rotate-secret`, headers });
      await logged.inject({
        method: 'POST',
        url: '/macro/v1/weights',
        headers,
        payload: { date: '2026-12-01', weight_kg: 77.7 },
      });
      const w = new WebhookService(logged.deps.db, fitness, {
        key,
        allowPrivate: true,
        clock: () => new Date(Date.now() + 60_000),
        log: logged.log,
      });
      await w.runOnce();
      const log = lines.join('\n');
      expect(log).toContain('webhook delivered');
      expect(log).not.toContain(secret.slice(6, 30));
      expect(log).not.toContain('receiver-token-123');
      expect(log).not.toContain('weight_kg');
      expect(log).not.toContain('webhook-signature');
    } finally {
      await logged.close();
    }
  });
});
