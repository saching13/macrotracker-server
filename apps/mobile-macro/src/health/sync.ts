import type { LocalWrite, Tx } from '@macrotracker/mobile-core/sync';
import { plan, type SyncTable } from '@macrotracker/shared';
import { and, desc, eq, gte, isNotNull, notLike, sql } from 'drizzle-orm';
import { AppState } from 'react-native';
import type { MacroData } from '../data/macro-data';
import { isSynced } from '../data/plan';
import { health_records, log_entries, sync_state, weight_entries } from '../db/schema';
import { type HealthChoices, readPref } from '../prefs/prefs';
import { localDate } from '../time';
import { HealthError, type HealthDevice, type HealthRecord, type HealthWeight, READ_DAYS } from './device';
import { readChoices, readDone, saveDone } from './settings';
import { type Compared, compareNext, isSame, keyOf, OLD_MARK, type SentKind } from './wanted';

/*
 * Makes Health say what the diary says. There's no queue of changes: each
 * sync compares the diary with `health_records`, the list of what this app
 * has put there, so it also sees edits from the web and other phones, and one
 * that was cut short is finished by the next.
 *
 * Before Health is touched, the list says that the record is uncertain, and
 * afterwards what it is. So whatever step the app is killed after, the next
 * sync saves that record again (in its own place) or removes it.
 */

export interface HealthSync {
  data: MacroData;
  accountId: string;
  device: HealthDevice;
  /** Whether the account is still whole and signed in; asked before every step. */
  goOn: () => boolean;
}

export interface HealthResult {
  /** It went through everything. False: stopped, and the next sync goes on. */
  finished: boolean;
  /** Kinds Health doesn't let this app save. */
  denied: SentKind[];
  /** How many of each couldn't be saved or removed for another reason. */
  failed: Record<SentKind, number>;
  /** Why weigh-ins couldn't be read. iOS doesn't say when it isn't allowed. */
  unread: 'denied' | 'failed' | null;
}

const PAGE = 100;
/** After so many in a row, Health itself has a problem, such as Android's limit on how much an app may write in a while. */
const MOST_FAILURES = 5;
const DAY = 86_400_000;

const TABLE = { meal: log_entries, weight: weight_entries } as const;

/** This account's data is what's on the phone, all of it, and Health is on. */
function whole({ data, accountId, goOn }: HealthSync): boolean {
  return (
    goOn() &&
    !data.loadingFoods &&
    isSynced(data) &&
    data.db.select({ id: sync_state.account_id }).from(sync_state).get()?.id === accountId &&
    readChoices(data.db, accountId).on
  );
}

export async function syncHealth(s: HealthSync): Promise<HealthResult | null> {
  if (!whole(s) || (await s.device.state()) !== 'available') return null;
  const started = s.data.now();
  const result: HealthResult = { finished: false, denied: [], failed: { meal: 0, weight: 0 }, unread: null };
  for (const kind of ['weight', 'meal'] as const) {
    if ((await send(s, kind, result)) === 'stopped') return result;
  }
  // Last: what it adds is an edit, and the account's sync of it ends this one.
  if ((await read(s, started, result)) === 'stopped') return result;
  result.finished = true;
  if (result.denied.length + result.failed.meal + result.failed.weight === 0 && !result.unread) {
    saveDone(s.data, s.accountId, { at: s.data.now().toISOString() });
  }
  return result;
}

const sendsKind = (c: HealthChoices, kind: SentKind) => (kind === 'meal' ? c.writeMeals : c.writeWeight);

/** Everything of one kind: what's gone from the diary first, then what's new or different. */
async function send(s: HealthSync, kind: SentKind, result: HealthResult): Promise<'done' | 'stopped'> {
  const { data, accountId } = s;
  const now = () => readChoices(data.db, accountId);
  let inARow = 0;
  /** False: no more of this kind. */
  const change = async (id: string, to: Compared['wanted']): Promise<boolean> => {
    try {
      await put(s, kind, id, to);
      inARow = 0;
      return true;
    } catch (e) {
      if (!(e instanceof HealthError)) throw e;
      if (e.code === 'denied') {
        result.denied.push(kind);
        return false;
      }
      result.failed[kind]++;
      return ++inARow < MOST_FAILURES;
    }
  };

  if (!sendsKind(now(), kind)) return 'done';
  for (const id of gone(data, accountId, kind)) {
    if (!whole(s)) return 'stopped';
    if (!(await change(id, null))) return 'done';
  }
  let after = '';
  for (;;) {
    if (!whole(s)) return 'stopped';
    const page = compareNext(data, accountId, kind, now(), after, PAGE);
    if (page.length === 0) return 'done';
    for (const { id, listed, wanted } of page) {
      after = id;
      if (wanted ? isSame(listed, wanted) : listed == null) continue;
      // Food planned for later today goes when its time has come. Until then, what was there before is wrong.
      const later = wanted !== null && Date.parse(wanted.record.at) > data.now().getTime();
      if (later && listed == null) continue;
      if (!whole(s) || !sendsKind(now(), kind)) return 'stopped';
      if (!(await change(id, later ? null : wanted))) return 'done';
    }
    // Lets the screen draw between pages with nothing to change.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** Rows this app has put there that aren't in the diary anymore. */
function gone(data: MacroData, accountId: string, kind: SentKind): string[] {
  const table = TABLE[kind];
  return data.db
    .select({ id: health_records.row_id })
    .from(health_records)
    .where(
      and(
        eq(health_records.account_id, accountId),
        eq(health_records.kind, kind),
        isNotNull(health_records.fingerprint),
        sql`not exists (select 1 from ${table} where ${table.id} = ${health_records.row_id})`,
      ),
    )
    .all()
    .map((r) => r.id);
}

async function put(s: HealthSync, kind: SentKind, id: string, to: Compared['wanted']): Promise<void> {
  const { data, accountId, device } = s;
  const note = (fingerprint: string | null) =>
    list(data.db, { account_id: accountId, kind, row_id: id, fingerprint, at: data.now().toISOString() });
  note('');
  if (to) await device.save(to.record satisfies HealthRecord);
  else await device.remove(kind, keyOf(accountId, id));
  note(to?.fingerprint ?? null);
}

function list(db: Pick<Tx, 'insert'>, row: typeof health_records.$inferInsert): void {
  db.insert(health_records)
    .values(row)
    .onConflictDoUpdate({
      target: [health_records.account_id, health_records.kind, health_records.row_id],
      set: { fingerprint: row.fingerprint, at: row.at },
    })
    .run();
}

// ── weigh-ins from other apps ──

/** Read again each time: a scale may bring its readings late. */
const AGAIN_DAYS = 2;
/** This app and the old one. A tool that installs them may add to their ids. */
const OURS = ['com.macrotracker.macro', 'com.sachig2013.macrotracker'];
const isOurs = (w: HealthWeight) => OURS.some((id) => w.source.startsWith(id));
const second = (at: string) => Math.floor(Date.parse(at) / 1000);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function read(s: HealthSync, started: Date, result: HealthResult): Promise<'done' | 'stopped'> {
  const { data, accountId, device } = s;
  if (!whole(s)) return 'stopped';
  if (!readChoices(data.db, accountId).readWeight) return 'done';
  // Behind another app or the lock screen, the system may refuse. Coming back syncs again.
  if (AppState.currentState === 'background') return 'done';
  const last = readDone(data.db, accountId).read;
  const to = started.getTime();
  const from = last === null ? to - READ_DAYS * DAY : Math.min(Date.parse(last), to) - AGAIN_DAYS * DAY;
  // Only the phone that read a weigh-in knows that it was deleted. So a first
  // read goes on from the newest the account has, or it would bring those back.
  const newest = last === null ? newestRead(data) : null;
  let found: HealthWeight[];
  try {
    found = (await device.weights(new Date(from).toISOString(), started.toISOString())).filter(
      (w) => !isOurs(w),
    );
  } catch (e) {
    if (!(e instanceof HealthError)) throw e;
    result.unread = e.code;
    return 'done';
  }
  if (!whole(s)) return 'stopped';
  await addWeights(s, found, from, newest);
  // While nothing has ever arrived, it looks back all the way: reading may only be allowed later.
  if (found.length > 0 || last !== null) saveDone(data, accountId, { read: started.toISOString() });
  return 'done';
}

/** When the account's newest weigh-in from Health was, whichever phone read it. */
function newestRead(data: MacroData): number | null {
  const row = data.db
    .select({ at: weight_entries.created_at })
    .from(weight_entries)
    .where(and(isNotNull(weight_entries.health_uuid), notLike(weight_entries.health_uuid, `${OLD_MARK}%`)))
    .orderBy(desc(weight_entries.created_at))
    .limit(1)
    .get();
  return row ? Date.parse(row.at) : null;
}

async function addWeights(
  { data, accountId }: HealthSync,
  found: HealthWeight[],
  from: number,
  newest: number | null,
): Promise<void> {
  const here = data.db
    .select({ uuid: weight_entries.health_uuid, at: weight_entries.created_at, kg: weight_entries.weight_kg })
    .from(weight_entries)
    .where(
      sql`${isNotNull(weight_entries.health_uuid)} or ${gte(weight_entries.created_at, new Date(from - DAY).toISOString())}`,
    )
    .all();
  const seen = new Set(
    data.db
      .select({ id: health_records.row_id })
      .from(health_records)
      .where(and(eq(health_records.account_id, accountId), eq(health_records.kind, 'imported')))
      .all()
      .map((r) => r.id),
  );
  const known = new Set([
    ...seen,
    ...(readPref(data.db, 'health_ignored_imports') ?? []),
    ...here.flatMap((w) => w.uuid ?? []),
  ]);
  const { min, max } = plan.WEIGHT_KG;
  const fresh: HealthWeight[] = [];
  for (const w of found) {
    if (known.has(w.id) || !(w.kg >= min && w.kg <= max)) continue;
    if (here.some((h) => second(h.at) === second(w.at) && Math.abs(h.kg - w.kg) < 0.01)) continue;
    if (newest !== null && Date.parse(w.at) <= newest) continue;
    known.add(w.id);
    fresh.push(w);
  }
  const at = data.now().toISOString();
  const note = (db: Pick<Tx, 'insert'>) => {
    for (const w of found) {
      if (!seen.has(w.id))
        list(db, { account_id: accountId, kind: 'imported', row_id: w.id, fingerprint: null, at });
    }
  };
  if (fresh.length === 0) return note(data.db);
  await data.write(
    fresh.map((w): LocalWrite<SyncTable> => ({
      table: 'weight_entries',
      op: 'upsert',
      row: {
        // Two phones that read the same one make the same row.
        id: UUID.test(w.id) ? w.id.toLowerCase() : data.uuid(),
        local_date: localDate(new Date(w.at)),
        weight_kg: w.kg,
        source: 'import',
        health_uuid: w.id,
        created_at: new Date(w.at).toISOString(),
      },
    })),
    note,
  );
}
