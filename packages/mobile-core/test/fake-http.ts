import { SyncHttpError } from '../src/sync/types.ts';
import type { FakeServer } from './fake-server.ts';

/*
 * Whole servers at addresses, for tests of signing in and changing servers:
 * the account routes and one domain's sync, over a stand-in for `fetch`. Only
 * what the apps call; the real answers are apps/api's.
 */

interface Account<T extends string> {
  id: string;
  password: string;
  data: FakeServer<T>;
}

interface Issued {
  email: string;
  live: boolean;
}

export class FakeHost<T extends string> {
  readonly accounts = new Map<string, Account<T>>();
  /** By number `n`, whose tokens are `access-n` and `refresh-n` (unique across hosts). */
  readonly sessions = new Map<string, Issued>();
  /** Invite and reset links not used yet, by token. */
  readonly links = new Map<string, { type: 'invite' | 'recovery'; email: string }>();
  /** A server from before the domain had its own address. */
  tooOld = false;

  constructor(
    /** The sync routes' first part, like `macro`. */
    readonly domain: string,
  ) {}

  /** The sign-ins still valid here. */
  live(): string[] {
    return [...this.sessions].filter(([, s]) => s.live).map(([n]) => n);
  }
}

export interface SeenRequest {
  origin: string;
  path: string;
  method: string;
  auth: string | null;
  body: Record<string, unknown> | null;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refuse = (status: number, code: string, message = code) =>
  json({ error: { code, message, request_id: 'r' } }, status);

let issued = 0;

/** Every address a phone could reach. Give `fetch` to `global.fetch`. */
export class FakeNetwork<T extends string> {
  /** What answers at an origin; an address that isn't here doesn't answer. `page` is some other website. */
  readonly at = new Map<string, FakeHost<T> | 'page'>();
  readonly seen: SeenRequest[] = [];
  /** Runs before a request is answered: throw to lose it, wait to hold it. */
  before: ((r: SeenRequest) => Promise<void> | void) | null = null;

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const [, origin, path] = /^(https?:\/\/[^/]+)([^?]*)/.exec(req.url)!;
    const text = req.method === 'GET' ? '' : await req.text();
    const seen: SeenRequest = {
      origin: origin!,
      path: path!,
      method: req.method,
      auth: req.headers.get('authorization'),
      body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
    };
    this.seen.push(seen);
    await this.before?.(seen);
    if (req.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const host = this.at.get(origin!);
    if (!host) throw new TypeError('Network request failed');
    if (host === 'page')
      return new Response('<html>Hello</html>', { headers: { 'content-type': 'text/html' } });
    try {
      return this.answer(host, seen, new URL(req.url).searchParams);
    } catch (e) {
      if (e instanceof SyncHttpError) return refuse(e.status, e.code, e.message);
      throw e;
    }
  };

  private open(host: FakeHost<T>, email: string): Response {
    const n = String(++issued);
    host.sessions.set(n, { email, live: true });
    return this.tokens(host, n);
  }

  private tokens(host: FakeHost<T>, n: string): Response {
    const { email } = host.sessions.get(n)!;
    return json({
      access_token: `access-${n}`,
      refresh_token: `refresh-${n}`,
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      device_id: '00000000-0000-4000-8000-0000000000dd',
      user: { id: host.accounts.get(email)!.id, email, role: 'member', display_name: null },
    });
  }

  private answer(host: FakeHost<T>, r: SeenRequest, query: URLSearchParams): Response {
    const body = r.body as never;
    if (r.path === '/v1/meta')
      return json({ name: 'macrotracker-server', version: '1', api_version: 1, signup: 'invite' });
    if (r.path === '/v1/auth/login') {
      const { email, password } = body as { email: string; password: string };
      if (host.accounts.get(email)?.password !== password) {
        return refuse(401, 'invalid_credentials', 'Invalid login credentials');
      }
      return this.open(host, email);
    }
    if (r.path === '/v1/auth/complete-link') {
      const { type, token_hash, password } = body as { type: string; token_hash: string; password: string };
      const link = host.links.get(token_hash);
      if (link?.type !== type) return refuse(401, 'link_invalid');
      host.links.delete(token_hash);
      host.accounts.get(link.email)!.password = password;
      for (const s of host.sessions.values()) if (s.email === link.email) s.live = false;
      return this.open(host, link.email);
    }
    if (r.path === '/v1/auth/refresh') {
      const n = (body as { refresh_token: string }).refresh_token.replace('refresh-', '');
      return host.sessions.get(n)?.live ? this.tokens(host, n) : refuse(401, 'session_expired');
    }
    const sync = new RegExp(`^/${host.domain}/v1/sync/(\\w+)$`).exec(r.path)?.[1];
    if (r.path !== '/v1/auth/logout' && (!sync || host.tooOld)) return refuse(404, 'not_found');
    const session = host.sessions.get((r.auth ?? '').replace('Bearer access-', ''));
    if (!session?.live) return refuse(401, 'unauthorized');
    if (!sync) {
      session.live = false;
      return new Response(null, { status: 204 });
    }
    const { data } = host.accounts.get(session.email)!;
    if (sync === 'status') return json(data.status());
    if (sync === 'push') return json(data.push(body));
    if (sync === 'bootstrap') return json(data.bootstrap(body));
    return json(data.pull(Number(query.get('since')), Number(query.get('limit'))));
  }
}
