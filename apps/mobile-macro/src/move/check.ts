import type { SqliteStore, WireRow } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { inArray } from 'drizzle-orm';
import type { MacroData } from '../data/macro-data';
import { macroTables, reference_foods, sync_row_revs, user_profile } from '../db/schema';
import { COMPARED_TABLES, compareRows, type Comparison, type Rows, rowKey } from './compare';
import type { OldApp } from './old-app';
import { MoveProblem } from './problem';
import { advice, type DifferenceGroup, groupDifferences } from './words';

/* The check: the old app's rows against this account's, after a sync. Only reads. */

export interface Checked {
  found: Comparison;
  groups: DifferenceGroup[];
  /** What to do about the differences; none when everything matches. */
  advice: string[];
}

export interface SignedIn {
  userId: string | null;
  email: string | null;
  serverUrl: string | null;
}

/**
 * Throws unless the old app's data is this account's. Before the first sync
 * the server isn't known yet, so ask again after it.
 */
export async function checkSameAccount(
  old: OldApp,
  me: SignedIn,
  store: Pick<SqliteStore<SyncTable>, 'meta'>,
): Promise<void> {
  const { account } = old;
  const meta = await store.meta();
  const mine = me.userId ?? meta.accountId;
  if (account.accountId === null) {
    throw new MoveProblem(
      'The Old App Isn’t Connected to a Server',
      `Its data is only on this iPhone, so there’s nothing to compare yet. In its settings, open Account & Sync, tap “Connect to a server”, sign in to ${
        me.serverUrl ?? 'your server'
      }${me.email ? ` as ${me.email}` : ''}, and let it sync. Then close it and choose its folder again.`,
    );
  }
  if (mine !== null && account.accountId !== mine) {
    throw new MoveProblem(
      'The Old App Belongs to Another Account',
      `Its data belongs to ${account.email ?? 'another account'}${
        account.serverUrl ? ` on ${account.serverUrl}` : ''
      }, and this app is signed in as ${me.email ?? 'someone else'}. Nothing was compared or copied. To bring that data here, sign in to this app with that account.`,
    );
  }
  if (meta.serverId !== null && meta.accountId === mine && account.serverId !== meta.serverId) {
    throw new MoveProblem(
      'The Old App Uses Another Server',
      `It syncs with ${account.serverUrl ?? 'another server'}, and this app with ${
        me.serverUrl ?? 'a different one'
      }. Nothing was compared or copied. Sign in to the same server in both apps, then choose the folder again.`,
    );
  }
  if (account.phase === 'replace') {
    throw new MoveProblem(
      'The Old App Is Still Getting Your Data',
      'It’s signed in, but hasn’t finished downloading your account. Open it, wait until Account & Sync shows when it last synced, close it, then choose the folder again.',
    );
  }
}

export function checkAgainstAccount(old: OldApp, data: MacroData): Checked {
  const { db } = data;
  const here = Object.fromEntries(
    COMPARED_TABLES.map((t) => [t, db.select().from(macroTables[t]).all() as WireRow[]]),
  ) as unknown as Rows;
  const revs = new Map(
    db
      .select()
      .from(sync_row_revs)
      .all()
      .map((r) => [rowKey(r.tbl, r.row_id), r.rev]),
  );
  const found = compareRows(old.rows, here, old.sync, revs);

  const names = new Map(old.foodNames);
  // The names used here win: they're what the diary shows.
  for (const rows of [old.rows, here]) {
    for (const r of [...rows.foods, ...rows.recipes]) names.set(String(r.id), String(r.name));
  }
  const unnamed = found.differences.flatMap((d) => {
    const id = d.here?.food_id;
    return typeof id === 'string' && !names.has(id) ? [id] : [];
  });
  for (let i = 0; i < unnamed.length; i += 500) {
    for (const f of db
      .select({ id: reference_foods.id, name: reference_foods.name })
      .from(reference_foods)
      .where(inArray(reference_foods.id, unnamed.slice(i, i + 500)))
      .all()) {
      names.set(f.id, f.name);
    }
  }
  const profile = db.select().from(user_profile).get();
  const groups = groupDifferences(found, {
    names,
    unitMass: profile?.unit_mass ?? 'kg',
    unitEnergy: profile?.unit_energy ?? 'kcal',
  });
  return { found, groups, advice: groups.length > 0 ? advice(found, old.account) : [] };
}
