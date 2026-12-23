import { engine, type plan } from '@macrotracker/shared';
import { localDate } from '../time';
import type { Energy } from '../ui/energy';
import { fullDate, weekdayName } from '../ui/format';

/* What Strategy and the screens it opens say. */

/** "Monday, in 3 days". */
export function nextCheckInText({ nextCheckIn, daysUntil }: engine.CheckInStatus): string {
  const day = weekdayName(engine.weekdayOf(engine.toDay(nextCheckIn)));
  return `${day}, ${daysUntil === 1 ? 'tomorrow' : `in ${daysUntil} days`}`;
}

/** "2,612 ± 140 kcal a day". */
export const expenditureText = (e: engine.Estimate, energy: Energy): string =>
  `${energy.format(e.expenditureKcal)} ± ${energy.format(e.confidenceBandKcal)} ${energy.unit} a day`;

/** The local day of a stored time; null when it can't be read. */
export function dayOf(at: string | null): string | null {
  const time = at === null ? null : new Date(at);
  return time === null || Number.isNaN(time.getTime()) ? null : localDate(time);
}

/** "Jan 1, 2026 – Mar 3, 2026", or "Started Jan 1, 2026" while nothing says when it ended. */
export function goalDates(goal: plan.GoalRow): string {
  const end = dayOf(goal.ended_at);
  if (end === null) return `Started ${fullDate(goal.start_date)}`;
  return end === goal.start_date
    ? fullDate(goal.start_date)
    : `${fullDate(goal.start_date)} – ${fullDate(end)}`;
}

/** "12 weigh-ins, 1 logged day". */
export function windowText({ weighInsInWindow: w, loggedDaysInWindow: d }: engine.EngineState): string {
  return `${w} ${w === 1 ? 'weigh-in' : 'weigh-ins'}, ${d} ${d === 1 ? 'logged day' : 'logged days'}`;
}
