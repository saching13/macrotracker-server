import { FakeHost, FakeNetwork, FakeServer } from '@macrotracker/mobile-core/test/fake-server';
import { MACRO_SYNC, type SyncTable } from '@macrotracker/shared';
import { sync_outbox, sync_rejected, sync_row_revs, sync_state } from '@macrotracker/mobile-core/sync-tables';
import { macroTables } from '../src/db/schema';
import { deletePref } from '../src/prefs/prefs';
import { ACCOUNT, openDb, startSignedIn } from './app';
import { clearPhone, PhotoNetwork } from './photo-kit';

/*
 * Servers at addresses, for tests of the whole app: `HOME` is where
 * `startSignedIn` says the phone is signed in (ME), `AWAY` another server with
 * another account (YOU).
 */

export const HOME = 'http://100.64.0.7:8080';
export const AWAY = 'http://100.64.0.9:8080';
export const ME = 'me@example.com';
export const YOU = 'you@example.com';
export const PASSWORD = 'correct horse';
export const OTHER = '00000000-0000-4000-8000-000000000002';

export function addAccount(host: FakeHost<SyncTable>, email: string, id: string, serverId: string) {
  const data = new FakeServer<SyncTable>({ def: MACRO_SYNC, now: Date.now, accountId: id, serverId });
  host.accounts.set(email, { id, password: PASSWORD, data });
  return data;
}

/** An empty phone (signed in at HOME, or not) and the two servers. `photos` is their Fitness side. */
export async function startNetwork(signedIn = true) {
  const db = await openDb();
  for (const t of [...Object.values(macroTables), sync_outbox, sync_rejected, sync_row_revs, sync_state]) {
    db.delete(t).run();
  }
  deletePref(db, 'photos_clearing');
  await clearPhone();
  const net = new FakeNetwork<SyncTable>();
  const home = new FakeHost<SyncTable>('macro');
  const away = new FakeHost<SyncTable>('macro');
  const mine = addAccount(home, ME, ACCOUNT, '00000000-0000-4000-8000-0000000000aa');
  const yours = addAccount(away, YOU, OTHER, '00000000-0000-4000-8000-0000000000bb');
  net.at.set(HOME, home);
  net.at.set(AWAY, away);
  const photos = new PhotoNetwork(net);
  global.fetch = photos.fetch as typeof fetch;
  startSignedIn(signedIn);
  // The token `startSignedIn` saves.
  if (signedIn) home.sessions.set('Bearer a', { email: ME, live: true });
  return { db, net, home, away, mine, yours, photos };
}
