import type { SyncRow } from '@macrotracker/shared';
import { and, asc, eq, gt, gte, isNotNull, like, or, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { foodsById } from '../data/foods';
import type { MacroData } from '../data/macro-data';
import { recipesById } from '../data/recipes';
import { health_records, log_entries, weight_entries } from '../db/schema';
import type { HealthChoices } from '../prefs/prefs';
import { entryTime, localDate } from '../time';
import type { HealthRecord } from './device';

/* What of the diary should be in Health, and what each record says there. Read from the database, nothing is changed. */

export type SentKind = 'meal' | 'weight';

/** A diary row beside what this app has in Health for it. */
export interface Compared {
  id: string;
  /** Undefined: never sent. Otherwise as in `health_records`. */
  listed: string | null | undefined;
  /** Null: it shouldn't be there. */
  wanted: { record: HealthRecord; fingerprint: string } | null;
}

/** What the old app writes on a row it has put in Health itself. */
export const OLD_MARK = 'mt:';
/** Days added by Import History, in either app (actions.ts). */
const IMPORTED = 'Imported from ';

export const keyOf = (accountId: string, id: string) => `${accountId}/${id}`;

/**
 * Whether the old app's record of this row stands, which only that app can
 * change. After Send Again, what it had sent by then is this app's.
 */
export const isOldApps = (row: { health_uuid: string | null; created_at: string }, again: string | null) =>
  row.health_uuid?.startsWith(OLD_MARK) === true &&
  !(again !== null && Date.parse(row.created_at) < Date.parse(again));

/** Beyond what a sync changes: the server keeps 15 digits of a number. */
const rounded = (n: number) => Number(n.toFixed(3));

/** The next rows after `after`, by id, that are in Health or might have to be. */
export function compareNext(
  data: MacroData,
  accountId: string,
  kind: SentKind,
  choices: HealthChoices,
  after: string,
  limit: number,
): Compared[] {
  return kind === 'meal'
    ? meals(data, accountId, choices, after, limit)
    : weights(data, accountId, choices, after, limit);
}

/** Only narrows it down: times are compared as text here, and exactly in `sends`. */
function candidates(
  table: { id: SQLiteColumn; created_at: SQLiteColumn; health_uuid: SQLiteColumn },
  { since, again }: HealthChoices,
  after: string,
): SQL | undefined {
  const from = new Date(Date.parse(since) - 86_400_000).toISOString();
  return and(
    gt(table.id, after),
    or(
      isNotNull(health_records.row_id),
      gte(table.created_at, from),
      again === null ? undefined : like(table.health_uuid, `${OLD_MARK}%`),
    ),
  );
}

const listedAs = (accountId: string, kind: SentKind, id: SQLiteColumn) =>
  and(eq(health_records.account_id, accountId), eq(health_records.kind, kind), eq(health_records.row_id, id));

function sends(
  row: { health_uuid: string | null; created_at: string },
  listed: boolean,
  { since, again }: HealthChoices,
): boolean {
  if (row.health_uuid?.startsWith(OLD_MARK)) return !isOldApps(row, again);
  return listed || Date.parse(row.created_at) >= Date.parse(since);
}

function meals(
  data: MacroData,
  accountId: string,
  choices: HealthChoices,
  after: string,
  limit: number,
): Compared[] {
  const rows = data.db
    .select({ row: log_entries, list: health_records })
    .from(log_entries)
    .leftJoin(health_records, listedAs(accountId, 'meal', log_entries.id))
    .where(candidates(log_entries, choices, after))
    .orderBy(asc(log_entries.id))
    .limit(limit)
    .all();
  const recipes = recipesById(data);
  const foods = new Map(
    foodsById(
      data,
      rows.flatMap(({ row }) => row.food_id ?? []),
    ).map((f) => [f.id, f.name]),
  );
  return rows.map(({ row, list }): Compared => {
    const quick = row.food_id === null && row.recipe_id === null;
    const name = quick
      ? 'Quick Add'
      : ((row.food_id === null ? undefined : foods.get(row.food_id)) ??
        (row.recipe_id === null ? undefined : recipes.get(row.recipe_id)?.name) ??
        null);
    const wants =
      sends(row, list !== null, choices) &&
      !(quick && row.serving_label?.startsWith(IMPORTED)) &&
      [row.kcal, row.protein_g, row.carb_g, row.fat_g].some((n) => n > 0);
    return {
      id: row.id,
      listed: list === null ? undefined : list.fingerprint,
      wanted: wants ? meal(row, name, keyOf(accountId, row.id)) : null,
    };
  });
}

function meal(row: SyncRow<'log_entries'>, name: string | null, key: string): Compared['wanted'] {
  const { kcal, protein_g, carb_g, fat_g } = row;
  return {
    record: {
      kind: 'meal',
      key,
      at: new Date(`${row.local_date}T${entryTime(row)}:00`).toISOString(),
      meal: row.meal,
      name,
      kcal,
      protein_g,
      carb_g,
      fat_g,
    },
    // The day and time as logged, not the moment: a trip to another time zone changes no meal.
    fingerprint: JSON.stringify([
      row.local_date,
      row.logged_time ?? `${row.meal} ${row.created_at}`,
      ...[kcal, protein_g, carb_g, fat_g].map(rounded),
      name,
    ]),
  };
}

function weights(
  data: MacroData,
  accountId: string,
  choices: HealthChoices,
  after: string,
  limit: number,
): Compared[] {
  return data.db
    .select({ row: weight_entries, list: health_records })
    .from(weight_entries)
    .leftJoin(health_records, listedAs(accountId, 'weight', weight_entries.id))
    .where(candidates(weight_entries, choices, after))
    .orderBy(asc(weight_entries.id))
    .limit(limit)
    .all()
    .map(({ row, list }): Compared => {
      const wants = row.source === 'manual' && row.weight_kg > 0 && sends(row, list !== null, choices);
      const made = new Date(row.created_at);
      // One logged for an earlier day counts for that day.
      const at = localDate(made) === row.local_date ? made : new Date(`${row.local_date}T12:00:00`);
      return {
        id: row.id,
        listed: list === null ? undefined : list.fingerprint,
        wanted: wants
          ? {
              record: {
                kind: 'weight',
                key: keyOf(accountId, row.id),
                at: at.toISOString(),
                kg: row.weight_kg,
              },
              fingerprint: JSON.stringify([row.local_date, row.created_at, rounded(row.weight_kg)]),
            }
          : null,
      };
    });
}

/** Whether what's there says what it should. A food whose name isn't on this phone now keeps the one it was sent with. */
export function isSame(
  listed: string | null | undefined,
  { record, fingerprint }: NonNullable<Compared['wanted']>,
) {
  if (!listed) return false;
  if (listed === fingerprint) return true;
  if (record.kind !== 'meal' || record.name !== null) return false;
  const numbers = (f: string) => JSON.stringify((JSON.parse(f) as unknown[]).slice(0, -1));
  return numbers(listed) === numbers(fingerprint);
}
