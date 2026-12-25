import { DEFAULT_REMINDERS, readPref, readReminders, writePref } from '../../src/prefs/prefs';
import { testDb } from '../../test/db';

it('reminders are off, at 8 PM, until someone chooses', async () => {
  const db = await testDb();
  expect(DEFAULT_REMINDERS).toEqual({ daily: false, time: '20:00', checkIn: false });
  expect(readReminders(db)).toEqual(DEFAULT_REMINDERS);
  writePref(db, 'reminders', { daily: true, time: '07:30', checkIn: false });
  expect(readReminders(db)).toEqual({ daily: true, time: '07:30', checkIn: false });
  expect(readPref(db, 'reminders')).toEqual({ daily: true, time: '07:30', checkIn: false });
});
