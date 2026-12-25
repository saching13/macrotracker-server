import { POSE_LABEL } from '@macrotracker/mobile-photos/core';
import { isStatDate, units } from '@macrotracker/shared';
import type { WireRow } from '@macrotracker/mobile-core/sync';
import type { PhotoSyncInfo } from '../photos/provider';
import { PHOTOS_STAY } from '../photos/words';
import { entryTime, localDate } from '../time';
import { formatNumber, fullDate, nutrientText, timeLabel, weekdayName } from '../ui/format';
import type { Comparison, Difference, Kind } from './compare';
import type { Prefs } from '../prefs/prefs';
import type { OldAccount, OldPhoto } from './old-app';
import type { NotCopiedReason, PhotoPlan } from './photos';

/* What the check found, in plain words. */

const KIND_WORDS: Record<Kind, readonly [one: string, many: string]> = {
  diary: ['diary entry', 'diary entries'],
  foods: ['food', 'foods'],
  recipes: ['recipe', 'recipes'],
  goals: ['goal', 'goals'],
  programs: ['program', 'programs'],
  targets: ['daily target', 'daily targets'],
  weights: ['weight', 'weights'],
};

export const number = formatNumber;
export const count = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`;
export const countOf = (kind: Kind, n: number) => count(n, ...KIND_WORDS[kind]);

/** "a", "a and b", "a, b and c". */
export const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

export interface WordsContext {
  /** Names of foods and recipes by id, from both apps. */
  names: ReadonlyMap<string, string>;
  unitMass: string;
  unitEnergy: string;
}

const day = (date: unknown) => fullDate(String(date));
/** The phone's date at a stored time, which is in UTC. */
const dayOf = (time: unknown) => fullDate(localDate(new Date(String(time))));

const energy = (kcal: unknown, c: WordsContext) =>
  `${number(units.kcalToDisplay(Number(kcal), c.unitEnergy))} ${units.energyLabel(c.unitEnergy)}`;
const mass = (kg: unknown, c: WordsContext) =>
  `${number(units.kgToDisplay(Number(kg), c.unitMass), 1)} ${units.massLabel(c.unitMass)}`;

const GOALS: Record<string, string> = {
  lose: 'Lose weight',
  maintain: 'Maintain weight',
  gain: 'Gain weight',
};
const goal = (type: unknown) => GOALS[String(type)] ?? 'Goal';

function entryName(row: WireRow, c: WordsContext): string {
  const id = (row.food_id ?? row.recipe_id) as string | null;
  if (id === null) return 'Quick Add';
  return c.names.get(id) ?? (row.food_id !== null ? 'Unknown Food' : 'Unknown Recipe');
}

/** What it is: "Oats, Dec 1, 2026 at 8:30 AM". */
function title(d: Difference, c: WordsContext): string {
  const row = d.old ?? d.here;
  if (!row) return c.names.get(d.id) ?? (d.kind === 'recipes' ? 'Unknown Recipe' : 'Unknown Food');
  switch (d.kind) {
    case 'diary':
      return `${entryName(row, c)}, ${day(row.local_date)} at ${timeLabel(entryTime(row as unknown as Parameters<typeof entryTime>[0]))}`;
    case 'foods':
    case 'recipes':
      return String(row.name);
    case 'goals':
      return `${goal(row.goal_type)}, from ${day(row.start_date)}`;
    case 'programs':
      return `${goal(row.goal_type)}, started ${dayOf(row.started_at)}`;
    case 'targets':
      return `${energy(row.kcal, c)} from ${day(row.effective_date)}${
        row.weekday == null ? '' : `, ${weekdayName(Number(row.weekday))}`
      }`;
    case 'weights':
      return `${mass(row.weight_kg, c)}, ${day(row.local_date)}`;
  }
}

type Say = (v: unknown, c: WordsContext, row: WireRow) => string;
const plain: Say = (v) => (typeof v === 'number' ? number(v, 2) : v == null || v === '' ? 'none' : String(v));
const grams: Say = (v) => (v == null ? 'none' : nutrientText(Number(v), 'g'));
const date: Say = (v) => (v == null ? 'none' : day(v));

/** Differences worth naming, most telling first. The rest are "other details". */
const FIELDS: Partial<Record<Kind, readonly (readonly [column: string, label: string, say: Say])[]>> = {
  diary: [
    ['food_id', 'food', (_, c, row) => entryName(row, c)],
    ['recipe_id', 'recipe', (_, c, row) => entryName(row, c)],
    ['local_date', 'day', date],
    ['logged_time', 'time', (v) => (v == null ? 'none' : timeLabel(String(v)))],
    [
      'serving_amount',
      'amount',
      (v, _, row) => `${plain(v, _, row)} ${String(row.serving_label ?? '')}`.trim(),
    ],
    ['quantity', 'amount', plain],
    ['kcal', 'calories', energy],
    ['protein_g', 'protein', grams],
    ['carb_g', 'carbs', grams],
    ['fat_g', 'fat', grams],
  ],
  foods: [
    ['name', 'name', plain],
    ['brand', 'brand', plain],
    ['barcode', 'barcode', plain],
    ['kcal_per_serving', 'calories', energy],
    ['protein_g', 'protein', grams],
    ['carb_g', 'carbs', grams],
    ['fat_g', 'fat', grams],
    ['is_favorite', 'star', (v) => (v === 1 ? 'starred' : 'not starred')],
  ],
  recipes: [
    ['name', 'name', plain],
    ['servings', 'servings', plain],
    ['total_kcal', 'calories', energy],
  ],
  goals: [
    ['goal_type', 'goal', goal],
    ['target_weight_kg', 'target weight', (v, c) => (v == null ? 'none' : mass(v, c))],
    ['status', 'status', plain],
    ['start_date', 'start', date],
  ],
  programs: [
    ['goal_type', 'goal', goal],
    ['active', 'state', (v) => (v === 1 ? 'in use' : 'not in use')],
    ['program_style', 'style', plain],
  ],
  targets: [
    ['kcal', 'calories', energy],
    ['protein_g', 'protein', grams],
    ['carb_g', 'carbs', grams],
    ['fat_g', 'fat', grams],
  ],
  weights: [
    ['weight_kg', 'weight', mass],
    ['local_date', 'day', date],
  ],
};

/** "calories 304 kcal in the old app, 380 kcal here". Empty unless it's in both. */
function detail(d: Difference, c: WordsContext): string {
  if (d.where !== 'both') return '';
  if (d.old && d.here) {
    for (const [column, label, say] of FIELDS[d.kind] ?? []) {
      if (!d.fields.includes(column)) continue;
      const a = say(d.old[column], c, d.old);
      const b = say(d.here[column], c, d.here);
      // Too close to tell apart when rounded: leave it to the next one.
      if (a !== b) return `${label} ${a} in the old app, ${b} here`;
    }
  }
  if (d.fields.includes('parts')) return d.kind === 'recipes' ? 'other ingredients' : 'other servings';
  return 'other details';
}

export function describe(d: Difference, c: WordsContext): string {
  const more = detail(d, c);
  return more ? `${title(d, c)}: ${more}` : title(d, c);
}

export interface DifferenceGroup {
  where: Difference['where'];
  title: string;
  /** One for each kind: "3 diary entries", with examples. */
  rows: { kind: Kind; title: string; examples: string[] }[];
  footer: string;
}

const EXAMPLES = 3;
const TITLES: Record<Difference['where'], string> = {
  old: 'Only in the Old App',
  here: 'Only in Your Account',
  both: 'Not the Same',
};

/** Newest first, by whatever date a row has. */
const when = (d: Difference) => {
  const row = d.old ?? d.here ?? {};
  return String(
    row.local_date ?? row.effective_date ?? row.start_date ?? row.started_at ?? row.created_at ?? '',
  );
};

export function groupDifferences(found: Comparison, c: WordsContext): DifferenceGroup[] {
  return (['old', 'here', 'both'] as const).flatMap((where) => {
    const all = found.differences.filter((d) => d.where === where);
    if (all.length === 0) return [];
    const rows = (Object.keys(KIND_WORDS) as Kind[]).flatMap((kind) => {
      const some = all.filter((d) => d.kind === kind).sort((a, b) => (when(a) < when(b) ? 1 : -1));
      if (some.length === 0) return [];
      const examples = some.slice(0, EXAMPLES).map((d) => describe(d, c));
      if (some.length > EXAMPLES) examples.push(`and ${number(some.length - EXAMPLES)} more`);
      return [{ kind, title: countOf(kind, some.length), examples }];
    });
    return [{ where, title: TITLES[where], rows, footer: causes(where, all) }];
  });
}

function causes(where: Difference['where'], all: readonly Difference[]): string {
  const n = (cause: Difference['cause']) => all.filter((d) => d.cause === cause).length;
  const some = (k: number) => (k === all.length ? (k === 1 ? 'This' : `All ${number(k)}`) : number(k));
  const is = (k: number) => (k === 1 ? 'is' : 'are');
  const out: string[] = [];
  const waiting = n('waiting');
  const behind = n('behind');
  if (waiting > 0) {
    out.push(
      where === 'here'
        ? `${some(waiting)} ${waiting === 1 ? 'was' : 'were'} deleted in the old app, which hasn’t sent that yet.`
        : `${some(waiting)} ${is(waiting)} still waiting to sync in the old app.`,
    );
  }
  if (behind > 0) {
    out.push(
      where === 'old'
        ? `${some(behind)} ${behind === 1 ? 'was' : 'were'} deleted from your account since the old app last synced.`
        : `${some(behind)} changed in your account since the old app last synced.`,
    );
  }
  return out.join(' ');
}

/** What to do about the differences. */
export function advice(found: Comparison, account: OldAccount): string[] {
  const out: string[] = [];
  const again = 'Then close it and choose its folder again.';
  if (account.phase === 'off') {
    return [
      `The old app isn’t connected to the server anymore, so nothing in it can be sent. In its settings, open Account & Sync, tap “Connect to a server”, sign in${
        account.email ? ` as ${account.email}` : ''
      }, and choose “Combine”. ${again}`,
    ];
  }
  out.push(`Open the old app and, in its settings, open Account & Sync and tap “Sync now”. ${again}`);
  if (account.lastError) out.push(`Its last sync didn’t work: “${account.lastError}”`);
  if (account.rejected > 0) {
    out.push(
      `The server refused ${count(account.rejected, 'change', 'changes')} from the old app, which it won’t send again by itself.`,
    );
  }
  if (found.differences.some((d) => d.cause === 'unknown')) {
    out.push(
      'If something is still listed after that: in Account & Sync, tap “Disconnect this phone”, connect again, and choose “Combine”. Where both have something, your account’s version is kept.',
    );
  }
  return out;
}

// ── progress photos ──

const photosCount = (n: number) => count(n, 'photo', 'photos');

/** "Front, Dec 1, 2026". */
export const photoTitle = ({ pose, date }: OldPhoto): string =>
  `${POSE_LABEL[pose]}, ${isStatDate(date) ? fullDate(date) : 'unknown day'}`;

export const WHY_NOT_COPIED: Record<NotCopiedReason, string> = {
  missing: 'Its file isn’t in the old app’s folder.',
  unreadable: 'Its file couldn’t be read. Choose the folder again to try once more.',
  damaged: 'Its file is damaged or empty.',
  invalid: 'The old app’s record of it can’t be read.',
  different: 'Your account has another image for it, which was kept.',
};

const megabytes = (bytes: number) => `${number(Math.max(0.1, bytes / 1_000_000), 1)} MB`;

/** Where it stands: "3 photos to copy, 4.1 MB". */
export function photosSummary(plan: PhotoPlan): string {
  const { toCopy, copied, here, deletedSince, notCopied } = plan;
  if (toCopy.length > 0) {
    const size = toCopy.reduce((sum, p) => sum + p.size, 0);
    const rest = `${photosCount(toCopy.length)} to copy, ${megabytes(size)}`;
    return copied > 0 ? `Copied ${number(copied)}. ${rest}` : rest;
  }
  if (copied > 0) return `Copied ${photosCount(copied)}`;
  if (here + deletedSince + notCopied.length === 0) return 'None in the old app';
  return here + deletedSince > 0 ? 'Nothing new to copy' : 'None could be copied';
}

/** What else there is to say about them. */
export function photosNotes(plan: PhotoPlan, sync: PhotoSyncInfo): string[] {
  const { copied, here, deletedSince, toCopy } = plan;
  const out: string[] = [];
  if (toCopy.length > 0) {
    out.push(
      'They’re only on this iPhone, in the old app. Copying leaves them there. Keep this screen open.',
    );
  }
  if (here > 0) out.push(`${number(here)} ${here === 1 ? 'is' : 'are'} here already.`);
  if (deletedSince > 0) {
    out.push(
      `${photosCount(deletedSince)} copied before and deleted since ${
        deletedSince === 1 ? 'stays' : 'stay'
      } deleted. The old app still has ${deletedSince === 1 ? 'it' : 'them'}.`,
    );
  }
  if (copied + here > 0) {
    if (copied > 0) out.push('The photos are on this iPhone now, under Body.');
    if (!sync.served) out.push(PHOTOS_STAY);
    else if (sync.waiting > 0) {
      out.push(`${photosCount(sync.waiting)} ${sync.waiting === 1 ? 'is' : 'are'} still to upload.`);
    }
    if (sync.failed > 0) {
      out.push(`Your server refused ${photosCount(sync.failed)}. Photos, under Body, says why.`);
    }
  }
  return out;
}

// ── reminders ──

/** "Log Your Food at 7:30 AM and Weekly Check-In"; empty when none is on. */
export const remindersText = ({ daily, time, checkIn }: Prefs['reminders']): string =>
  list([...(daily ? [`Log Your Food at ${timeLabel(time)}`] : []), ...(checkIn ? ['Weekly Check-In'] : [])]);
