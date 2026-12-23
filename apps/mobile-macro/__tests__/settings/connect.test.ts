import { ApiError } from '@macrotracker/api-client';
import { checkServer, signInMessage } from '../../src/settings/connect';
import { AWAY, HOME, startNetwork } from '../../test/network';

let n: Awaited<ReturnType<typeof startNetwork>>;
beforeEach(async () => {
  n = await startNetwork(false);
});

it('takes a server over plain HTTP, and sends it nothing secret', async () => {
  expect(await checkServer(HOME)).toBe(HOME);
  expect(n.net.seen.map((r) => [r.path, r.auth, r.body])).toEqual([
    ['/v1/meta', null, null],
    ['/macro/v1/sync/status', null, null],
  ]);
});

it('says which of the things that can be wrong it is', async () => {
  n.net.at.set('http://router', 'page');
  await expect(checkServer('http://router')).rejects.toThrow('There’s no MacroTracker server at router.');
  n.away.tooOld = true;
  await expect(checkServer(AWAY)).rejects.toThrow(/100\.64\.0\.9:8080 is too old for this app/);
  await expect(checkServer('http://nowhere:1')).rejects.toThrow(
    /^No answer from nowhere:1\. Check the address/,
  );
  const failing = (message: string) => (global.fetch = () => Promise.reject(new TypeError(message)));
  failing('The Internet connection appears to be offline.');
  await expect(checkServer(HOME)).rejects.toThrow('This phone is offline');
  failing('A server with the specified hostname could not be found.');
  await expect(checkServer('http://typo.example')).rejects.toThrow('There’s no server called typo.example');
  global.fetch = () => Promise.resolve(new Response('bad gateway', { status: 502 }));
  await expect(checkServer(HOME)).rejects.toThrow(/has a problem \(error 502\)/);
  global.fetch = () =>
    Promise.resolve(new Response(JSON.stringify({ name: 'macrotracker-server', api_version: 2 })));
  await expect(checkServer(HOME)).rejects.toThrow(/newer than this app/);
});

it('follows a server that sends the phone to HTTPS, so the password goes there', async () => {
  const redirected = (url: string) => {
    const res = new Response(JSON.stringify({ name: 'macrotracker-server', api_version: 1 }));
    Object.defineProperty(res, 'url', { value: url });
    return res;
  };
  global.fetch = (input) => Promise.resolve(redirected(String(input).replace('http://', 'https://')));
  expect(await checkServer('http://macro.example.com')).toBe('https://macro.example.com');
  // Another host is somebody else's.
  global.fetch = () => Promise.resolve(redirected('https://login.example.net/v1/meta'));
  expect(await checkServer('http://macro.example.com')).toBe('http://macro.example.com');
});

it('puts the server’s refusals in words', () => {
  const say = (status: number, code: string, link = false) =>
    signInMessage(new ApiError(status, code, 'x'), HOME, link);
  expect(say(401, 'invalid_credentials')).toBe('Wrong email or password.');
  expect(say(429, 'rate_limited')).toMatch(/Too many attempts/);
  expect(say(403, 'not_provisioned')).toMatch(/isn’t set up/);
  expect(say(502, 'auth_unavailable')).toMatch(/has a problem/);
  expect(say(401, 'link_invalid', true)).toMatch(/expired or was already used/);
  expect(say(422, 'weak_password', true)).toMatch(/less common password/);
  expect(signInMessage(new Error('Update the app'), HOME)).toBe('Update the app');
});
