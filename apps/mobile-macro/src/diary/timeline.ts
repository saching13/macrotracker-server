import type { DiaryEntry } from '../data/types';
import type { DiaryHours } from '../prefs/prefs';

export interface TimelineHour {
  /** 0 to 23. */
  hour: number;
  /** By time. */
  entries: DiaryEntry[];
  kcal: number;
}

/**
 * A row for every hour from Diary Hours' first to its last, and further when
 * there's food outside them, or it's `now` outside them (null on another day).
 */
export function timeline(
  entries: readonly DiaryEntry[],
  { from, to }: DiaryHours,
  now: number | null,
): TimelineHour[] {
  const at = (e: DiaryEntry) => Number(e.time.slice(0, 2));
  const used = [...entries.map(at), ...(now === null ? [] : [now])];
  const first = Math.min(from, ...used);
  const last = Math.max(Math.min(to, 23), ...used);
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const hour = first + i;
    const mine = entries.filter((e) => at(e) === hour);
    return { hour, entries: mine, kcal: mine.reduce((sum, e) => sum + e.kcal, 0) };
  });
}
