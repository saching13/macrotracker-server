import { engine } from '@macrotracker/shared';
import { checkInDay, plannedReminders } from '../../src/reminders/plan';

const OFF = { daily: false, time: '20:00', checkIn: false };
const at = (date: string, time = '12:00') => new Date(`${date}T${time}:00`);
/** 2026-12-28 is a Monday, the check-in day here. */
const status = (today: string, lastCheckIn: string) => engine.checkInSchedule({ today, lastCheckIn, dow: 0 });
const checkIns = (today: string, last: string, time?: string) =>
  plannedReminders({ ...OFF, checkIn: true }, status(today, last), at(today, time)).map(
    (p) => `${p.date} ${p.time}`,
  );

it('plans nothing that isn’t on', () => {
  expect(plannedReminders(OFF, status('2026-12-24', '2026-12-21'), at('2026-12-24'))).toEqual([]);
});

it('Log Your Food comes every day at its time, whatever time it is now', () => {
  for (const time of ['06:00', '23:00']) {
    expect(plannedReminders({ ...OFF, daily: true, time: '07:30' }, null, at('2026-12-24', time))).toEqual([
      expect.objectContaining({ id: 'daily', opens: 'diary', time: '07:30', date: null }),
    ]);
  }
});

it('the check-in comes at 9 AM on the next check-in day', () => {
  expect(checkIns('2026-12-24', '2026-12-21')).toEqual(['2026-12-28 09:00']);
  // On the day itself it's still to come until 9.
  expect(checkIns('2026-12-28', '2026-12-21', '08:59')).toEqual(['2026-12-28 09:00']);
});

it('while one is overdue, none is planned', () => {
  expect(checkIns('2026-12-28', '2026-12-21', '09:00')).toEqual([]);
  expect(checkIns('2026-12-30', '2026-12-21')).toEqual([]);
});

it('checking in moves it on a week, also when it was done early', () => {
  expect(checkIns('2026-12-28', '2026-12-28')).toEqual(['2027-01-04 09:00']);
  expect(checkIns('2026-12-26', '2026-12-26')).toEqual(['2027-01-04 09:00']);
  expect(checkIns('2026-12-27', '2026-12-26')).toEqual(['2027-01-04 09:00']);
  expect(checkIns('2026-12-28', '2026-12-26', '08:00')).toEqual(['2027-01-04 09:00']);
  // Three days before is this week's own.
  expect(checkIns('2026-12-25', '2026-12-25')).toEqual(['2026-12-28 09:00']);
});

it('without a program there’s no check-in to remind of', () => {
  expect(plannedReminders({ ...OFF, checkIn: true }, null, at('2026-12-24'))).toEqual([]);
});

it('the day never moves back as days pass without a check-in', () => {
  const days = Array.from({ length: 7 }, (_, i) => checkInDay(status(`2026-12-2${i + 2}`, '2026-12-21')));
  expect(new Set(days)).toEqual(new Set(['2026-12-28']));
});
