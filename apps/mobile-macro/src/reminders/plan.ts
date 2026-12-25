import { addDays, engine } from '@macrotracker/shared';
import type { Prefs } from '../prefs/prefs';
import { localDate, localTime } from '../time';

/* Which reminders are to come, as times on the clock: they stay at 8 PM when the time zone or daylight saving changes. */

export type ReminderId = 'daily' | 'check-in';
/** What a tap on one opens. */
export type ReminderTarget = 'diary' | 'check-in';

export interface Planned {
  id: ReminderId;
  title: string;
  body: string;
  opens: ReminderTarget;
  /** `HH:mm`. */
  time: string;
  /** The one day it comes; null for every day. */
  date: string | null;
}

export const CHECK_IN_TIME = '09:00';

/** The day the next check-in is wanted: past or today when it's due. */
export function checkInDay(status: engine.CheckInStatus): string {
  // One done up to two days early already counts for the coming day.
  const covered =
    !status.isDue && status.lastCheckIn >= addDays(status.nextCheckIn, -engine.EARLY_CHECK_IN_DAYS);
  return covered ? addDays(status.nextCheckIn, 7) : status.nextCheckIn;
}

/**
 * The daily one repeats by itself. The check-in's comes once, on its day: when
 * that passes, none is planned until the check-in is done (or its next day comes).
 */
export function plannedReminders(
  prefs: Prefs['reminders'],
  checkIn: engine.CheckInStatus | null,
  now: Date,
): Planned[] {
  const out: Planned[] = [];
  if (prefs.daily) {
    out.push({
      id: 'daily',
      title: 'Time to log your food',
      body: 'A quick log keeps your targets accurate.',
      opens: 'diary',
      time: prefs.time,
      date: null,
    });
  }
  if (prefs.checkIn && checkIn) {
    const date = checkInDay(checkIn);
    if (`${date} ${CHECK_IN_TIME}` > `${localDate(now)} ${localTime(now)}`) {
      out.push({
        id: 'check-in',
        title: 'Your weekly check-in is ready',
        body: 'See how last week went and review your new targets.',
        opens: 'check-in',
        time: CHECK_IN_TIME,
        date,
      });
    }
  }
  return out;
}
