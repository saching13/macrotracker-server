import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {
  WEBHOOK_TEST_EVENT,
  type CreateWebhookBody,
  type UpdateWebhookBody,
  type Webhook,
  type WebhookDelivery,
  type WebhookEventType,
  type WebhookPayload,
} from '@macrotracker/shared';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { withContext, type Db, type Tx } from '../db/client.js';
import * as s from '../db/schema.js';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { live } from './engine.js';
import type { FitnessDataService } from './fitness-data.js';

// ── Secrets: Standard Webhooks signing, encrypted at rest ──

/** A new signing secret: `whsec_` + base64 of 32 random bytes (the Standard Webhooks format). */
export function newSecret(): string {
  return `whsec_${randomBytes(32).toString('base64')}`;
}

function secretBytes(secret: string): Buffer {
  return Buffer.from(secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret, 'base64');
}

/**
 * The `webhook-signature` header value: `v1,` + base64 HMAC-SHA256 of
 * `{id}.{timestamp}.{body}`, keyed by the secret's decoded bytes.
 */
export function signature(secret: string, id: string, timestamp: number, body: string): string {
  const mac = createHmac('sha256', secretBytes(secret)).update(`${id}.${timestamp}.${body}`).digest('base64');
  return `v1,${mac}`;
}

/**
 * Checks a delivery the way a receiver should: any `v1` signature in the
 * (space-separated) header matches, and the timestamp is within `toleranceS`
 * of now. Exported for tests and as a reference for receivers.
 */
export function verifySignature(
  secret: string,
  headers: { 'webhook-id': string; 'webhook-timestamp': string; 'webhook-signature': string },
  body: string,
  now: Date = new Date(),
  toleranceS = 300,
): boolean {
  const ts = Number(headers['webhook-timestamp']);
  if (!Number.isInteger(ts) || Math.abs(now.getTime() / 1000 - ts) > toleranceS) return false;
  const expected = Buffer.from(signature(secret, headers['webhook-id'], ts, body).slice(3), 'base64');
  return headers['webhook-signature'].split(' ').some((part) => {
    const [version, sig] = part.split(',', 2);
    if (version !== 'v1' || !sig) return false;
    const given = Buffer.from(sig, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/**
 * The key that encrypts stored signing secrets: HKDF-SHA256 of
 * WEBHOOK_SECRET_KEY, or of JWT_SECRET when that isn't set (a separate key
 * either way). Changing the material makes stored secrets unreadable: those
 * deliveries fail with `secret_unreadable` until the secret is rotated.
 */
export function webhookKey(material: string): Buffer {
  return Buffer.from(hkdfSync('sha256', material, 'macrotracker', 'webhook-secret-encryption-v1', 32));
}

/** AES-256-GCM, bound to the hook's id (so a sealed secret can't be moved to another hook). */
export function sealSecret(key: Buffer, hookId: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(hookId));
  const ct = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), ct]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function openSecret(key: Buffer, hookId: string, sealed: string): string {
  const [version, iv, tag, ct] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || ct === undefined) throw new Error('unknown secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(hookId));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

// ── Where hooks may point (SSRF) ──

/** Never a webhook target: this host, link-local (cloud metadata), unspecified, multicast, reserved. */
const ALWAYS_BLOCKED = new net.BlockList();
ALWAYS_BLOCKED.addSubnet('0.0.0.0', 8, 'ipv4');
ALWAYS_BLOCKED.addSubnet('127.0.0.0', 8, 'ipv4');
ALWAYS_BLOCKED.addSubnet('169.254.0.0', 16, 'ipv4');
ALWAYS_BLOCKED.addSubnet('224.0.0.0', 4, 'ipv4');
ALWAYS_BLOCKED.addSubnet('240.0.0.0', 4, 'ipv4');
ALWAYS_BLOCKED.addAddress('100.100.100.200', 'ipv4'); // Alibaba Cloud metadata, inside CGNAT space
ALWAYS_BLOCKED.addAddress('::', 'ipv6');
ALWAYS_BLOCKED.addAddress('::1', 'ipv6');
ALWAYS_BLOCKED.addSubnet('fe80::', 10, 'ipv6');
ALWAYS_BLOCKED.addSubnet('ff00::', 8, 'ipv6');
ALWAYS_BLOCKED.addAddress('fd00:ec2::254', 'ipv6'); // AWS metadata over IPv6

/** Private networks: the LAN, a tailnet (100.64.0.0/10), Docker networks. Allowed unless WEBHOOK_ALLOW_PRIVATE=false. */
const PRIVATE = new net.BlockList();
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');

/** Whether a webhook may connect to `ip`. */
export function addressAllowed(ip: string, allowPrivate: boolean): boolean {
  let addr = ip.replace(/^\[|\]$/g, '');
  // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1) is the IPv4 address.
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(addr);
  if (dotted) addr = dotted[1]!;
  else if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    addr = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const family = net.isIP(addr);
  if (family === 0) return false;
  const type = family === 6 ? 'ipv6' : 'ipv4';
  if (ALWAYS_BLOCKED.check(addr, type)) return false;
  return allowPrivate || !PRIVATE.check(addr, type);
}

class BlockedAddress extends Error {
  readonly code = 'EBLOCKED';
}

/**
 * Checks a hook's URL when it's saved: http or https, no credentials, and a
 * host that resolves only to allowed addresses. Delivery checks the
 * addresses again as it connects (DNS can change).
 */
export async function checkWebhookUrl(raw: string, allowPrivate: boolean): Promise<string> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest('invalid_webhook_url', 'Not a URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw badRequest('invalid_webhook_url', 'A webhook URL must be http or https');
  }
  if (url.username || url.password) {
    throw badRequest('invalid_webhook_url', "A webhook URL can't carry a user name or password");
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const blocked = () =>
    badRequest(
      'webhook_url_blocked',
      allowPrivate
        ? "Webhooks can't call this server itself, link-local or metadata addresses"
        : "Webhooks can't call private, loopback, link-local or metadata addresses on this server",
    );
  if (net.isIP(host)) {
    if (!addressAllowed(host, allowPrivate)) throw blocked();
    return url.toString();
  }
  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(host, { all: true });
  } catch {
    throw badRequest('webhook_url_unresolvable', `The host ${host} can't be resolved from this server`);
  }
  if (addresses.length === 0 || addresses.some((a) => !addressAllowed(a.address, allowPrivate)))
    throw blocked();
  return url.toString();
}

// ── Sending ──

export interface Outcome {
  /** The receiver's HTTP status; null when there was no response. */
  status: number | null;
  /** Null on a 2xx; otherwise a short code (`http_500`, `timeout`, `blocked_address`, …). */
  error: string | null;
}

export type Sender = (req: {
  url: string;
  headers: Record<string, string>;
  body: string;
}) => Promise<Outcome>;

function errorCode(err: unknown): string {
  const e = err as { name?: string; code?: string };
  if (err instanceof BlockedAddress) return 'blocked_address';
  if (e.name === 'AbortError' || e.name === 'TimeoutError' || e.code === 'ABORT_ERR') return 'timeout';
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return 'dns_failed';
  if (e.code === 'ECONNREFUSED') return 'connection_refused';
  if (e.code === 'ECONNRESET') return 'connection_reset';
  if (typeof e.code === 'string' && /CERT|SSL|TLS/.test(e.code)) return 'tls_error';
  return 'network_error';
}

/**
 * POSTs with Node's http/https, checking every address the host resolves to
 * as it connects (so a hostname can't be pointed at a blocked address after
 * it was saved). Redirects aren't followed; the response body is discarded.
 */
export function httpSender(opts: { allowPrivate: boolean; timeoutMs: number }): Sender {
  const lookup = ((hostname: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      if (addresses.length === 0 || addresses.some((a) => !addressAllowed(a.address, opts.allowPrivate))) {
        return callback(new BlockedAddress('blocked address'));
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  }) as unknown as net.LookupFunction;

  return (r) =>
    new Promise<Outcome>((resolve) => {
      let url: URL;
      try {
        url = new URL(r.url);
      } catch {
        resolve({ status: null, error: 'invalid_url' });
        return;
      }
      const host = url.hostname.replace(/^\[|\]$/g, '');
      // Node connects to IP literals without calling `lookup`.
      if (net.isIP(host) && !addressAllowed(host, opts.allowPrivate)) {
        resolve({ status: null, error: 'blocked_address' });
        return;
      }
      let settled = false;
      const done = (o: Outcome) => {
        if (settled) return;
        settled = true;
        resolve(o);
      };
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request(
        url,
        {
          method: 'POST',
          headers: { ...r.headers, 'content-length': String(Buffer.byteLength(r.body)) },
          lookup,
          agent: false,
          signal: AbortSignal.timeout(opts.timeoutMs),
        },
        (res) => {
          const status = res.statusCode ?? null;
          res.destroy();
          done({ status, error: status !== null && status >= 200 && status < 300 ? null : `http_${status}` });
        },
      );
      req.on('error', (err) => done({ status: null, error: errorCode(err) }));
      req.end(r.body);
    });
}

// ── The service ──

/** The waits before each retry: 8 attempts in all, the last about 24 hours after the first. */
export const RETRY_DELAYS_MS = [30, 120, 600, 3600, 3 * 3600, 8 * 3600, 12 * 3600].map((sec) => sec * 1000);
/** Deliveries in a row that fail for good before a hook is turned off. */
export const DISABLE_AFTER = 3;
/** How long events and the delivery log are kept. */
export const RETENTION_MS = 14 * 24 * 3600 * 1000;
/**
 * Events wait this long before they're built, so the rest of a phone's
 * upload (a finished workout's last sets) lands first.
 */
export const SETTLE_MS = 10_000;
/** How long an attempt holds a delivery (longer than the request timeout). */
const LEASE_MS = 60_000;
const MAX_HOOKS = 25;
const BATCH = 50;

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

const silent: Logger = { info() {}, warn() {}, error() {} };

export interface WebhookOptions {
  /** Encryption key for stored secrets (`webhookKey`). */
  key: Buffer;
  allowPrivate: boolean;
  timeoutMs?: number;
  clock?: () => Date;
  send?: Sender;
  log?: Logger;
  retryDelaysMs?: readonly number[];
  disableAfter?: number;
  settleMs?: number;
}

type HookRow = typeof s.webhooks.$inferSelect;
type DeliveryRow = typeof s.webhookDeliveries.$inferSelect;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * Subscriptions (the `/v1/webhooks` routes) and the delivery worker. Every
 * query runs in the account's own RLS context; the worker learns which
 * accounts have work from `app.webhook_due_users` and nothing else.
 */
export class WebhookService {
  private readonly clock: () => Date;
  private readonly send: Sender;
  private readonly log: Logger;
  private readonly delays: readonly number[];
  private readonly disableAfter: number;
  private readonly settleMs: number;
  private timers: NodeJS.Timeout[] = [];
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly db: Db,
    private readonly fitness: FitnessDataService,
    private readonly opts: WebhookOptions,
  ) {
    this.clock = opts.clock ?? (() => new Date());
    this.send =
      opts.send ?? httpSender({ allowPrivate: opts.allowPrivate, timeoutMs: opts.timeoutMs ?? 10_000 });
    this.log = opts.log ?? silent;
    this.delays = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.disableAfter = opts.disableAfter ?? DISABLE_AFTER;
    this.settleMs = opts.settleMs ?? SETTLE_MS;
  }

  private as<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withContext(this.db, { userId }, fn);
  }

  // ── Subscriptions ──

  async list(userId: string): Promise<Webhook[]> {
    const rows = await this.as(userId, (tx) =>
      tx.select().from(s.webhooks).where(eq(s.webhooks.userId, userId)).orderBy(asc(s.webhooks.createdAt)),
    );
    return rows.map(toWebhook);
  }

  private async hookRow(tx: Tx, userId: string, id: string): Promise<HookRow> {
    const [row] = await tx
      .select()
      .from(s.webhooks)
      .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.id, id)));
    if (!row) throw notFound('No such webhook');
    return row;
  }

  async create(userId: string, b: CreateWebhookBody): Promise<Webhook & { secret: string }> {
    const url = await checkWebhookUrl(b.url, this.opts.allowPrivate);
    const id = randomUUID();
    const secret = newSecret();
    const now = this.clock();
    const row = await this.as(userId, async (tx) => {
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.webhooks)
        .where(eq(s.webhooks.userId, userId));
      if (n >= MAX_HOOKS)
        throw conflict('too_many_webhooks', `An account can have up to ${MAX_HOOKS} webhooks`);
      const [created] = await tx
        .insert(s.webhooks)
        .values({
          id,
          userId,
          url,
          description: b.description || null,
          events: [...new Set(b.events)],
          secretEnc: sealSecret(this.opts.key, id, secret),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return created!;
    });
    return { ...toWebhook(row), secret };
  }

  async update(userId: string, id: string, b: UpdateWebhookBody): Promise<Webhook> {
    const url = b.url === undefined ? undefined : await checkWebhookUrl(b.url, this.opts.allowPrivate);
    const row = await this.as(userId, async (tx) => {
      await this.hookRow(tx, userId, id);
      const [updated] = await tx
        .update(s.webhooks)
        .set({
          ...(url === undefined ? {} : { url }),
          ...(b.events === undefined ? {} : { events: [...new Set(b.events)] }),
          ...(b.description === undefined ? {} : { description: b.description || null }),
          // On or off by hand: either way the server's verdict and the failure count start over.
          ...(b.active === undefined
            ? {}
            : { active: b.active, disabledReason: null, consecutiveFailures: 0 }),
          updatedAt: this.clock(),
        })
        .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.id, id)))
        .returning();
      return updated!;
    });
    return toWebhook(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const gone = await this.as(userId, (tx) =>
      tx
        .delete(s.webhooks)
        .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.id, id)))
        .returning({ id: s.webhooks.id }),
    );
    if (gone.length === 0) throw notFound('No such webhook');
  }

  /** A new secret, at once: deliveries from now on are signed with it. */
  async rotateSecret(userId: string, id: string): Promise<string> {
    const secret = newSecret();
    await this.as(userId, async (tx) => {
      await this.hookRow(tx, userId, id);
      await tx
        .update(s.webhooks)
        .set({ secretEnc: sealSecret(this.opts.key, id, secret), updatedAt: this.clock() })
        .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.id, id)));
    });
    return secret;
  }

  /** The hook's latest deliveries, newest first. */
  async deliveries(userId: string, id: string, limit = 50): Promise<WebhookDelivery[]> {
    const rows = await this.as(userId, async (tx) => {
      await this.hookRow(tx, userId, id);
      const d = s.webhookDeliveries;
      return tx
        .select({ d, type: s.webhookEvents.type })
        .from(d)
        .innerJoin(s.webhookEvents, eq(s.webhookEvents.id, d.eventId))
        .where(and(eq(d.userId, userId), eq(d.webhookId, id)))
        .orderBy(desc(d.createdAt), desc(d.id))
        .limit(limit);
    });
    return rows.map((r) => toDelivery(r.d, r.type));
  }

  /** Sends a `webhook.test` event now (once, no retries) and returns how it went. Works on a hook that's off. */
  async test(userId: string, id: string): Promise<WebhookDelivery> {
    const now = this.clock();
    const eventId = randomUUID();
    const payload: WebhookPayload = {
      id: eventId,
      type: WEBHOOK_TEST_EVENT,
      created_at: now.toISOString(),
      data: { webhook_id: id, message: 'A test delivery from MacroTracker' },
    };
    const body = JSON.stringify(payload);
    const { hook, delivery } = await this.as(userId, async (tx) => {
      const hook = await this.hookRow(tx, userId, id);
      await tx.insert(s.webhookEvents).values({
        id: eventId,
        userId,
        type: WEBHOOK_TEST_EVENT,
        subjectId: id,
        createdAt: now,
        processedAt: now,
        body,
      });
      const [delivery] = await tx
        .insert(s.webhookDeliveries)
        .values({
          userId,
          webhookId: id,
          eventId,
          test: true,
          nextAttemptAt: new Date(now.getTime() + LEASE_MS),
          createdAt: now,
        })
        .returning();
      return { hook, delivery: delivery! };
    });
    const { row } = await this.attempt(userId, { delivery, hook, body, eventId, type: WEBHOOK_TEST_EVENT });
    return toDelivery(row, WEBHOOK_TEST_EVENT);
  }

  // ── The worker ──

  /**
   * Runs the worker: due work every `intervalMs`, pruning hourly. With
   * `deliver` false (WEBHOOKS_ENABLED off) it only prunes: events existing
   * hooks still raise are dropped after the retention period, never sent.
   */
  start({ deliver = true, intervalMs = 5_000 }: { deliver?: boolean; intervalMs?: number } = {}): void {
    if (this.timers.length > 0) return;
    const tick = () => {
      if (this.running) return;
      this.running = this.runOnce()
        .catch((err: unknown) => this.log.error({ err }, 'webhook worker failed'))
        .finally(() => (this.running = null));
    };
    const prune = () =>
      this.prune().then(
        (n) => n > 0 && this.log.info({ events: n }, 'webhook events pruned'),
        (err: unknown) => this.log.error({ err }, 'webhook prune failed'),
      );
    this.timers = [setInterval(prune, 3600_000), setTimeout(prune, 60_000)];
    if (deliver) this.timers.push(setInterval(tick, intervalMs));
    for (const t of this.timers) t.unref();
  }

  /** Stops the worker and waits for a run in progress. */
  async stop(): Promise<void> {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    await this.running;
  }

  /** Drops events (and their deliveries) past the retention period, across accounts. */
  async prune(): Promise<number> {
    const before = new Date(this.clock().getTime() - RETENTION_MS);
    const res = await this.db.execute<{ n: number }>(
      sql`select app.webhook_prune(${before.toISOString()}::timestamptz) as n`,
    );
    return Number(res.rows[0]?.n ?? 0);
  }

  /** One pass: builds settled events into deliveries and makes the attempts that are due. */
  async runOnce(): Promise<{ events: number; attempts: number }> {
    const now = this.clock();
    const settled = new Date(now.getTime() - this.settleMs);
    const res = await this.db.execute<{ user_id: string }>(
      sql`select app.webhook_due_users(${now.toISOString()}::timestamptz, ${settled.toISOString()}::timestamptz, 100) as user_id`,
    );
    let events = 0;
    let attempts = 0;
    for (const { user_id: userId } of res.rows) {
      try {
        events += await this.processEvents(userId, now, settled);
        attempts += await this.deliverDue(userId);
      } catch (err) {
        this.log.error({ userId, err }, 'webhook run failed for an account');
      }
    }
    return { events, attempts };
  }

  /** Builds each settled event's body and queues it for every active hook that wants it. */
  private async processEvents(userId: string, now: Date, settled: Date): Promise<number> {
    const e = s.webhookEvents;
    const pending = await this.as(userId, (tx) =>
      tx
        .select()
        .from(e)
        .where(and(eq(e.userId, userId), isNull(e.processedAt), lte(e.createdAt, settled)))
        .orderBy(asc(e.createdAt))
        .limit(BATCH),
    );
    for (const ev of pending) {
      try {
        const built = await this.build(userId, ev);
        await this.as(userId, async (tx) => {
          const main = built.find((b) => b.type === ev.type);
          const mainBody = main
            ? JSON.stringify({
                id: ev.id,
                type: ev.type,
                created_at: ev.createdAt.toISOString(),
                data: main.data,
              })
            : null;
          const [claimed] = await tx
            .update(e)
            .set({ processedAt: now, body: mainBody })
            .where(and(eq(e.id, ev.id), isNull(e.processedAt)))
            .returning({ id: e.id });
          if (!claimed) return; // Another worker got it.
          const hooks = await tx
            .select({ id: s.webhooks.id, events: s.webhooks.events })
            .from(s.webhooks)
            .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.active, true)));
          for (const b of built) {
            const targets = hooks.filter((h) => h.events.includes(b.type));
            if (targets.length === 0) continue;
            let eventId = ev.id;
            if (b !== main) {
              // Derived events (pr.set) get their own id, built and processed at once.
              eventId = randomUUID();
              await tx.insert(e).values({
                id: eventId,
                userId,
                type: b.type,
                subjectId: ev.subjectId,
                createdAt: now,
                processedAt: now,
                body: JSON.stringify({
                  id: eventId,
                  type: b.type,
                  created_at: now.toISOString(),
                  data: b.data,
                }),
              });
            }
            await tx
              .insert(s.webhookDeliveries)
              .values(
                targets.map((h) => ({
                  userId,
                  webhookId: h.id,
                  eventId,
                  nextAttemptAt: now,
                  createdAt: now,
                })),
              )
              .onConflictDoNothing();
          }
        });
      } catch (err) {
        // Left unprocessed for the next run; it doesn't hold up the account's other events.
        this.log.error({ userId, event_id: ev.id, err }, 'webhook event build failed');
      }
    }
    return pending.length;
  }

  /**
   * What an event becomes, from the data as it now is. A workout that was
   * deleted or reopened meanwhile, or a weigh-in since deleted, sends nothing.
   */
  private async build(
    userId: string,
    ev: typeof s.webhookEvents.$inferSelect,
  ): Promise<{ type: WebhookEventType; data: unknown }[]> {
    const actor = { userId, deviceId: null };
    if (ev.type === 'workout.finished') {
      let workout;
      try {
        workout = await this.fitness.workout(actor, ev.subjectId);
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 404) return [];
        throw err;
      }
      if (workout.ended_at == null) return [];
      const out: { type: WebhookEventType; data: unknown }[] = [
        { type: 'workout.finished', data: { workout } },
      ];
      if (workout.prs.length > 0) {
        out.push({
          type: 'pr.set',
          data: {
            workout_id: workout.id,
            title: workout.title,
            local_date: workout.local_date,
            records: workout.prs,
          },
        });
      }
      return out;
    }
    if (ev.type === 'weight.logged') {
      const w = s.weightEntries;
      const [row] = await this.as(userId, (tx) =>
        tx
          .select()
          .from(w)
          .where(and(live(w, userId), eq(w.id, ev.subjectId))),
      );
      if (!row) return [];
      return [
        {
          type: 'weight.logged',
          data: { weight: { id: row.id, date: row.localDate, weight_kg: row.weightKg, source: row.source } },
        },
      ];
    }
    return [];
  }

  /** Claims the account's due deliveries (a lease, so no other run sends them meanwhile) and attempts each. */
  private async deliverDue(userId: string): Promise<number> {
    const d = s.webhookDeliveries;
    const now = this.clock();
    const claimed = await this.as(userId, async (tx) => {
      const due = await tx
        .select({ id: d.id })
        .from(d)
        .where(and(eq(d.userId, userId), eq(d.status, 'pending'), lte(d.nextAttemptAt, now)))
        .orderBy(asc(d.nextAttemptAt))
        .limit(BATCH)
        .for('update', { skipLocked: true });
      if (due.length === 0) return [];
      const ids = due.map((x) => x.id);
      await tx
        .update(d)
        .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
        .where(inArray(d.id, ids));
      return tx
        .select({ delivery: d, hook: s.webhooks, body: s.webhookEvents.body, type: s.webhookEvents.type })
        .from(d)
        .innerJoin(s.webhooks, eq(s.webhooks.id, d.webhookId))
        .innerJoin(s.webhookEvents, eq(s.webhookEvents.id, d.eventId))
        .where(inArray(d.id, ids))
        .orderBy(asc(d.createdAt));
    });
    // Hooks this run turned off: their later deliveries in the batch aren't sent.
    const off = new Set<string>();
    for (const c of claimed) {
      const hook = off.has(c.hook.id) ? { ...c.hook, active: false } : c.hook;
      const { disabled } = await this.attempt(userId, {
        ...c,
        hook,
        body: c.body ?? '',
        eventId: c.delivery.eventId,
      });
      if (disabled) off.add(c.hook.id);
    }
    return claimed.length;
  }

  /** One attempt: sign, send, record. */
  private async attempt(
    userId: string,
    c: { delivery: DeliveryRow; hook: HookRow; body: string; eventId: string; type: string },
  ): Promise<{ row: DeliveryRow; disabled: boolean }> {
    const { delivery, hook } = c;
    if (!hook.active && !delivery.test) {
      return this.record(
        userId,
        delivery,
        { status: null, error: 'webhook_disabled' },
        { final: true, count: false },
      );
    }
    let outcome: Outcome;
    let secret: string | null = null;
    try {
      secret = openSecret(this.opts.key, hook.id, hook.secretEnc);
    } catch {
      outcome = { status: null, error: 'secret_unreadable' };
    }
    if (secret !== null) {
      const timestamp = Math.floor(this.clock().getTime() / 1000);
      outcome = await this.send({
        url: hook.url,
        headers: {
          'content-type': 'application/json',
          'user-agent': 'MacroTracker-Webhooks/1',
          'webhook-id': c.eventId,
          'webhook-timestamp': String(timestamp),
          'webhook-signature': signature(secret, c.eventId, timestamp, c.body),
        },
        body: c.body,
      });
    }
    const result = await this.record(userId, delivery, outcome!, {
      final: delivery.test,
      count: !delivery.test,
    });
    const fields = {
      webhook_id: hook.id,
      delivery_id: delivery.id,
      event_id: c.eventId,
      event_type: c.type,
      attempt: result.row.attempts,
      response_status: outcome!.status,
    };
    if (outcome!.error === null) this.log.info(fields, 'webhook delivered');
    else this.log.warn({ ...fields, error: outcome!.error }, 'webhook delivery failed');
    return result;
  }

  /**
   * Records an attempt: success; a retry after the next backoff step; or,
   * with no retries left (or `final`), a failure for good, which counts
   * toward turning the hook off (unless `count` is false).
   */
  private async record(
    userId: string,
    delivery: DeliveryRow,
    outcome: Outcome,
    opts: { final: boolean; count: boolean },
  ): Promise<{ row: DeliveryRow; disabled: boolean }> {
    const now = this.clock();
    const attempts = delivery.attempts + (outcome.error === 'webhook_disabled' ? 0 : 1);
    const ok = outcome.error === null;
    const retry = !ok && !opts.final && attempts <= this.delays.length;
    const status = ok ? 'succeeded' : retry ? 'pending' : 'failed';
    const d = s.webhookDeliveries;
    const h = s.webhooks;
    return this.as(userId, async (tx) => {
      const [row] = await tx
        .update(d)
        .set({
          status,
          attempts,
          lastAttemptAt: outcome.error === 'webhook_disabled' ? delivery.lastAttemptAt : now,
          nextAttemptAt: retry ? new Date(now.getTime() + this.delays[attempts - 1]!) : null,
          responseStatus: outcome.status,
          error: outcome.error,
        })
        .where(and(eq(d.userId, userId), eq(d.id, delivery.id)))
        .returning();
      if (outcome.error === 'webhook_disabled') return { row: row!, disabled: false };
      const [hook] = await tx
        .update(h)
        .set({
          lastDeliveryAt: now,
          lastDeliveryStatus: ok ? 'succeeded' : 'failed',
          lastResponseStatus: outcome.status,
          ...(opts.count && ok ? { consecutiveFailures: 0 } : {}),
          ...(opts.count && status === 'failed'
            ? { consecutiveFailures: sql`${h.consecutiveFailures} + 1` }
            : {}),
        })
        .where(and(eq(h.userId, userId), eq(h.id, delivery.webhookId)))
        .returning();
      if (
        hook &&
        hook.active &&
        opts.count &&
        status === 'failed' &&
        hook.consecutiveFailures >= this.disableAfter
      ) {
        await this.disable(tx, userId, hook, now);
        return { row: row!, disabled: true };
      }
      return { row: row!, disabled: false };
    });
  }

  /** Turns a hook off after repeated failures; its queued deliveries fail with it. */
  private async disable(tx: Tx, userId: string, hook: HookRow, now: Date): Promise<void> {
    await tx
      .update(s.webhooks)
      .set({ active: false, disabledReason: 'failing', updatedAt: now })
      .where(and(eq(s.webhooks.userId, userId), eq(s.webhooks.id, hook.id)));
    await tx
      .update(s.webhookDeliveries)
      .set({ status: 'failed', nextAttemptAt: null, error: 'webhook_disabled' })
      .where(
        and(
          eq(s.webhookDeliveries.userId, userId),
          eq(s.webhookDeliveries.webhookId, hook.id),
          eq(s.webhookDeliveries.status, 'pending'),
        ),
      );
    await tx.insert(s.auditEvents).values({
      event: 'webhook.disabled',
      userId,
      actorId: null,
      details: { webhook_id: hook.id, reason: 'failing', consecutive_failures: hook.consecutiveFailures },
    });
    this.log.warn({ webhook_id: hook.id, userId }, 'webhook turned off after repeated failures');
  }
}

function toWebhook(h: HookRow): Webhook {
  return {
    id: h.id,
    url: h.url,
    description: h.description,
    events: h.events as WebhookEventType[],
    active: h.active,
    disabled_reason: h.disabledReason,
    consecutive_failures: h.consecutiveFailures,
    created_at: h.createdAt.toISOString(),
    last_delivery:
      h.lastDeliveryAt && h.lastDeliveryStatus
        ? {
            at: h.lastDeliveryAt.toISOString(),
            status: h.lastDeliveryStatus as 'succeeded' | 'failed',
            response_status: h.lastResponseStatus,
          }
        : null,
  };
}

function toDelivery(d: DeliveryRow, type: string): WebhookDelivery {
  return {
    id: d.id,
    event_id: d.eventId,
    event_type: type,
    status: d.status as WebhookDelivery['status'],
    attempts: d.attempts,
    response_status: d.responseStatus,
    error: d.error,
    created_at: d.createdAt.toISOString(),
    last_attempt_at: iso(d.lastAttemptAt),
    next_attempt_at: iso(d.nextAttemptAt),
  };
}
