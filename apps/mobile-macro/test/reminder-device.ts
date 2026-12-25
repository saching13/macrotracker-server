import type { Permission, ReminderDevice } from '../src/reminders/device';
import type { Planned, ReminderId, ReminderTarget } from '../src/reminders/plan';

/*
 * The phone's notifications for tests, which jest/setup.ts puts in place of
 * the native ones for every test (device.test.ts tests those).
 */

export const phone = {
  permission: 'ask' as Permission,
  /** What the person answers when asked. */
  answer: true,
  /** While set, the question stays open. */
  thinking: null as Promise<void> | null,
  asked: 0,
  planned: new Map<ReminderId, Planned>(),
  /** Each time the app planned. */
  arranged: [] as { planned: readonly Planned[]; leave: readonly ReminderId[] }[],
  /** Tapped before anyone listened: kept, as the system does. */
  waiting: null as ReminderTarget | null,
  listener: null as ((target: ReminderTarget) => void) | null,
  tap(target: ReminderTarget) {
    if (phone.listener) phone.listener(target);
    else phone.waiting = target;
  },
  reset() {
    Object.assign(phone, { permission: 'ask', answer: true, thinking: null, asked: 0 });
    Object.assign(phone, { planned: new Map(), arranged: [], waiting: null, listener: null });
  },
};

export const reminderDevice: ReminderDevice = {
  permission: async () => phone.permission,
  async allow() {
    if (phone.permission === 'ask') {
      phone.asked++;
      await phone.thinking;
      phone.permission = phone.answer ? 'granted' : 'denied';
    }
    return phone.permission === 'granted';
  },
  async arrange(planned, leave = []) {
    phone.arranged.push({ planned, leave });
    for (const id of ['daily', 'check-in'] as const) {
      if (leave.includes(id)) continue;
      const p = planned.find((x) => x.id === id);
      if (!p) phone.planned.delete(id);
      else if (phone.permission === 'granted') phone.planned.set(id, p);
    }
  },
  onTap(open) {
    phone.listener = open;
    if (phone.waiting) open(phone.waiting);
    phone.waiting = null;
    return () => void (phone.listener = null);
  },
};
