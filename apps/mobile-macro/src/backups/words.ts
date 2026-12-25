import { backup, type SyncTable } from '@macrotracker/shared';
import type { Unfinished } from '../sync/use-finished-sync';
import { localDate, localTime } from '../time';
import { formatNumber, formatTime, fullDate } from '../ui/format';
import { FileError } from '../files/pick';

/* What the Backups page says. */

/** What went wrong (`title`) and what to do (`message`), for the person. */
export class Problem extends Error {
  override readonly name = 'Problem';
  constructor(
    readonly title: string,
    message: string,
  ) {
    super(message);
  }
}

const FILE_PROBLEMS: Record<backup.BackupProblem, [title: string, message: string]> = {
  'not-a-backup': [
    'This Isn’t a Backup',
    'Choose a file exported from this app or the old one. Its name starts with “macrotracker_backup”.',
  ],
  older: ['This File Is Too Old', 'It’s from an older version of the old app. Update it, and export again.'],
  newer: ['This File Is Too New', 'It’s from a newer version. Update this app, then choose the file again.'],
  damaged: [
    'This File Is Damaged',
    'Part of it is missing or was changed. Copy it again from where you keep it, or choose another one.',
  ],
};

/** What to say about anything that can go wrong with a file; null when it isn't about the file. */
export function fileProblem(e: unknown): Problem | null {
  if (e instanceof backup.BackupError) return new Problem(...FILE_PROBLEMS[e.code]);
  if (e instanceof FileError) return new Problem('The File Couldn’t Be Used', e.message);
  return null;
}

/** Why there's no finished sync to go by. Nothing has been replaced yet. */
export function syncProblem(why: Unfinished, detail: string | null): Problem {
  switch (why) {
    case 'offline':
      return new Problem(
        'Your Account Couldn’t Be Reached',
        'Nothing was replaced. An import needs the latest from your server first. Make sure this phone is online and the server is running, then try again.',
      );
    case 'error':
      return new Problem(
        'Your Account Couldn’t Be Synced',
        `Nothing was replaced. An import needs a finished sync first${detail ? `: ${detail}` : ''}. Open Settings to see about it, then try again.`,
      );
    case 'not-ready':
      return new Problem('Your Account Isn’t Ready Yet', 'Wait a moment, then try again.');
    case 'closed':
      return new Problem('Stopped', 'The screen was closed.');
  }
}

/** The kinds of rows a person knows, in the order they're listed. */
export const KINDS = [
  { table: 'log_entries', title: 'Diary Entries', one: 'diary entry', many: 'diary entries' },
  { table: 'foods', title: 'Foods', one: 'food', many: 'foods' },
  { table: 'recipes', title: 'Recipes', one: 'recipe', many: 'recipes' },
  { table: 'weight_entries', title: 'Weights', one: 'weight', many: 'weights' },
  { table: 'body_metric_entries', title: 'Measurements', one: 'measurement', many: 'measurements' },
  { table: 'goals', title: 'Goals', one: 'goal', many: 'goals' },
  { table: 'programs', title: 'Programs', one: 'program', many: 'programs' },
  { table: 'targets', title: 'Daily Targets', one: 'daily target', many: 'daily targets' },
] as const satisfies readonly { table: SyncTable; title: string; one: string; many: string }[];

const OTHER: Partial<Record<string, readonly [one: string, many: string]>> = {
  food_servings: ['serving of a food', 'servings of foods'],
  recipe_items: ['ingredient', 'ingredients'],
  user_profile: ['profile', 'profiles'],
  app_meta: ['setting', 'settings'],
};

export const counted = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** "2 diary entries", for the rows of a table. */
export function countedRows(table: string, n: number): string {
  const kind = KINDS.find((k) => k.table === table);
  const [one, many] = kind ? [kind.one, kind.many] : (OTHER[table] ?? ['row', 'rows']);
  return counted(n, one, many);
}

/** "Jan 30, 2026, 7:08 AM", by this phone's clock. */
export function moment(iso: string): string {
  // The old app writes microseconds, which not every phone reads.
  const at = new Date(iso.replace(/(\.\d{3})\d+/, '$1'));
  return `${fullDate(localDate(at))}, ${formatTime(localTime(at))}`;
}
