import { addDays, daysBetween } from '@macrotracker/shared';

/*
 * The weeks the Diary can show, Monday to Sunday, numbered from the first one.
 * The numbers don't change as days pass, so the strip never has to renumber.
 */

/** A Monday, before anything the current app could have logged. */
export const FIRST_DAY = '2010-01-04';
/** How far ahead of today meals can be planned, in weeks. */
const AHEAD = 104;

/** 0 for the first week, and for anything before it. */
export const weekNumber = (date: string): number => Math.max(0, Math.floor(daysBetween(FIRST_DAY, date) / 7));

export const weekCount = (today: string): number => weekNumber(today) + AHEAD + 1;
export const lastDay = (today: string): string => addDays(FIRST_DAY, weekCount(today) * 7 - 1);
export const mondayOf = (week: number): string => addDays(FIRST_DAY, week * 7);
