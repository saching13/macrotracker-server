import type { Credentials, NextSession, SessionState } from '@macrotracker/mobile-core';
import { API_VERSION, MACRO_SYNC } from '@macrotracker/shared';

/*
 * Reaching a server someone typed the address of, and saying what's wrong when
 * it doesn't work. The server is checked before a password or an invitation
 * is sent, so neither goes to a wrong address, and a link isn't used up on a
 * server this app can't use.
 */

/** A sentence to show. */
export class ConnectError extends Error {}

const TIMEOUT_MS = 15_000;

/** The address without `http://`, as people say it. */
export const hostOf = (serverUrl: string) => serverUrl.replace(/^https?:\/\//, '');

const tooOld = (host: string) =>
  new ConnectError(`The server at ${host} is too old for this app. Update the server first.`);

/** Why there was no answer, as far as the system says (its words are in the phone's language, so often it can't tell). */
function noAnswer(e: unknown, host: string): ConnectError {
  const why = e instanceof Error ? e.message : '';
  if (/offline|not connected to the internet/i.test(why)) {
    return new ConnectError('This phone is offline. Connect it and try again.');
  }
  if (/hostname|resolve host/i.test(why)) {
    return new ConnectError(`There’s no server called ${host}. Check the address.`);
  }
  return new ConnectError(
    `No answer from ${host}. Check the address and this phone’s connection. For a server on your tailnet or home network, the phone has to be on it too.`,
  );
}

async function get(url: string, host: string): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { signal: abort.signal, headers: { accept: 'application/json' } });
  } catch (e) {
    throw noAnswer(e, host);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks that a server this app can use answers at the address, and returns
 * the address to use from now on: `https` when the server sends the phone there.
 */
export async function checkServer(serverUrl: string): Promise<string> {
  const host = hostOf(serverUrl);
  const res = await get(`${serverUrl}/v1/meta`, host);
  if (res.status >= 500) {
    throw new ConnectError(`The server at ${host} has a problem (error ${res.status}). Try again later.`);
  }
  const meta = (await res.json().catch(() => null)) as { name?: unknown; api_version?: unknown } | null;
  if (!res.ok || meta?.name !== 'macrotracker-server') {
    throw new ConnectError(`There’s no MacroTracker server at ${host}. Check the address.`);
  }
  if (typeof meta.api_version === 'number' && meta.api_version > API_VERSION) {
    throw new ConnectError(`The server at ${host} is newer than this app. Update the app first.`);
  }
  // A POST doesn't survive a redirect, so sign-in has to go to the right address itself.
  const secure = `https://${host}`;
  const base = res.url.startsWith(`${secure}/`) ? secure : serverUrl;
  // Without a token this is refused with 401 where it exists.
  if ((await get(`${base}/${MACRO_SYNC.name}/v1/sync/status`, host)).status === 404) throw tooOld(host);
  return base;
}

/** What to say when signing in failed, whatever threw. */
export function signInMessage(e: unknown, serverUrl: string, withLink = false): string {
  if (e instanceof ConnectError) return e.message;
  const host = hostOf(serverUrl);
  const { status, code } = e as { status?: unknown; code?: unknown };
  if (typeof status === 'number') {
    if (code === 'weak_password' || code === 'validation_error') {
      return withLink ? 'Choose a longer, less common password.' : 'Check the email address and password.';
    }
    if (code === 'not_provisioned')
      return `This account isn’t set up on ${host}. Ask the person who runs it.`;
    if (status === 429) return 'Too many attempts. Try again in a few minutes.';
    if (status >= 500) return `The server at ${host} has a problem (error ${status}). Try again later.`;
    if (status === 404) return tooOld(host).message;
    if (withLink)
      return 'This link has expired or was already used. Ask the person who sent it for a new one.';
    if (status === 401) return 'Wrong email or password.';
  }
  // From fetch itself, or sync's word for the same: no answer.
  if (e instanceof TypeError || (e instanceof Error && /^(AbortError|SyncNetworkError)$/.test(e.name))) {
    return noAnswer(e, host).message;
  }
  return e instanceof Error && e.message ? e.message : 'Couldn’t sign in.';
}

/** Checks the server, then signs in there. Whatever goes wrong is thrown as a sentence to show. */
export async function connect(
  openSession: SessionState['openSession'],
  serverUrl: string,
  credentials: Credentials,
): Promise<NextSession> {
  try {
    return await openSession(await checkServer(serverUrl), credentials);
  } catch (e) {
    throw new ConnectError(signInMessage(e, serverUrl, 'link' in credentials));
  }
}
