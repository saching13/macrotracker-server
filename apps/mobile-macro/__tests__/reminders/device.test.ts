import { Platform } from 'react-native';
import type * as Device from '../../src/reminders/device';
import type { Planned } from '../../src/reminders/plan';

/* The real ReminderDevice, over a phone's notifications in memory. */

interface Request {
  identifier: string;
  content: { title: string; data: Record<string, unknown> };
  trigger: Record<string, unknown>;
}
const mockPhone = {
  scheduled: new Map<string, Request>(),
  adds: 0,
  cancels: [] as string[],
  permission: { granted: true, canAskAgain: true },
  requested: [] as unknown[],
  channels: [] as unknown[],
  last: null as unknown,
  listener: null as (() => void) | null,
  handler: null as { handleNotification: () => Promise<object> } | null,
  /** Waited for before a list is given. */
  slow: null as Promise<void> | null,
};
jest.mock('expo-notifications/build/getAllScheduledNotificationsAsync', () => ({
  getAllScheduledNotificationsAsync: async () => {
    await mockPhone.slow;
    return [...mockPhone.scheduled.values()];
  },
}));
jest.mock('expo-notifications/build/scheduleNotificationAsync', () => ({
  scheduleNotificationAsync: async (r: Request) => {
    mockPhone.adds++;
    mockPhone.scheduled.set(r.identifier, r);
  },
}));
jest.mock('expo-notifications/build/cancelScheduledNotificationAsync', () => ({
  cancelScheduledNotificationAsync: async (id: string) => {
    mockPhone.cancels.push(id);
    mockPhone.scheduled.delete(id);
  },
}));
jest.mock('expo-notifications/build/NotificationPermissions', () => ({
  getPermissionsAsync: async () => mockPhone.permission,
  requestPermissionsAsync: async (what: unknown) => {
    mockPhone.requested.push(what);
    return mockPhone.permission;
  },
}));
jest.mock('expo-notifications/build/setNotificationChannelAsync', () => ({
  setNotificationChannelAsync: async (id: string, c: { name: string }) =>
    void mockPhone.channels.push([id, c.name]),
}));
jest.mock('expo-notifications/build/NotificationsHandler', () => ({
  setNotificationHandler: (h: typeof mockPhone.handler) => void (mockPhone.handler = h),
}));
jest.mock('expo-notifications/build/NotificationsEmitter', () => ({
  getLastNotificationResponse: () => mockPhone.last,
  clearLastNotificationResponse: () => void (mockPhone.last = null),
  addNotificationResponseReceivedListener: (fn: () => void) => {
    mockPhone.listener = fn;
    return { remove: () => void (mockPhone.listener = null) };
  },
}));
// The whole package registers for push when it's loaded.
jest.mock('expo-notifications', () => {
  throw new Error('imported expo-notifications itself');
});

const { reminderDevice: device } = jest.requireActual<typeof Device>('../../src/reminders/device');

const daily = (time = '20:00'): Planned => ({
  id: 'daily',
  title: 'Food',
  body: 'b',
  opens: 'diary',
  time,
  date: null,
});
const checkIn = (date: string): Planned => ({
  id: 'check-in',
  title: 'Check',
  body: 'b',
  opens: 'check-in',
  time: '09:00',
  date,
});
/** Jest's own `process.env` is a copy, which the clock doesn't follow; a function from outside its sandbox has the real one. */
const { env } = jest
  .requireActual<{ readFileSync: { constructor: (code: string) => () => NodeJS.Process } }>('node:fs')
  .readFileSync.constructor('return process')();
const zoneBefore = env.TZ;
const setZone = (tz: string) => void (env.TZ = tz);
const ios = Platform.OS;

beforeEach(() => {
  mockPhone.scheduled.clear();
  Object.assign(mockPhone, { adds: 0, cancels: [], requested: [], channels: [], last: null, slow: null });
  mockPhone.permission = { granted: true, canAskAgain: true };
  setZone('America/New_York');
});
afterEach(() => {
  Platform.OS = ios;
  if (zoneBefore === undefined) delete env.TZ;
  else env.TZ = zoneBefore;
});

it('ten starts plan each reminder once', async () => {
  for (let i = 0; i < 10; i++) await device.arrange([daily(), checkIn('2026-12-28')]);
  expect([...mockPhone.scheduled.keys()]).toEqual(['daily', 'check-in']);
  expect(mockPhone.adds).toBe(2);
});

it('a changed time replaces the reminder, and one that’s off is canceled', async () => {
  await device.arrange([daily(), checkIn('2026-12-28')]);
  await device.arrange([daily('07:30')]);
  expect(mockPhone.scheduled.size).toBe(1);
  expect(mockPhone.scheduled.get('daily')!.trigger).toMatchObject({ type: 'daily', hour: 7, minute: 30 });
  expect(mockPhone.cancels).toEqual(['check-in']);
});

it('leaves alone what isn’t known yet', async () => {
  await device.arrange([daily(), checkIn('2026-12-28')]);
  await device.arrange([daily()], ['check-in']);
  expect(mockPhone.scheduled.size).toBe(2);
});

it('plans nothing without permission, but still cancels', async () => {
  await device.arrange([daily()]);
  mockPhone.permission = { granted: false, canAskAgain: false };
  await device.arrange([checkIn('2026-12-28')]);
  expect(mockPhone.scheduled.size).toBe(0);
});

it('signing out while it’s planning leaves nothing', async () => {
  let go = () => undefined as void;
  mockPhone.slow = new Promise((r) => (go = r));
  const both = [device.arrange([daily()]), device.arrange([])];
  go();
  await Promise.all(both);
  expect(mockPhone.scheduled.size).toBe(0);
});

it('on iOS both keep to the clock, wherever the phone goes', async () => {
  Platform.OS = 'ios';
  await device.arrange([daily(), checkIn('2027-01-04')]);
  expect(mockPhone.scheduled.get('check-in')!.trigger).toEqual({
    type: 'calendar',
    year: 2027,
    month: 1,
    day: 4,
    hour: 9,
    minute: 0,
    repeats: false,
  });
});

it('on Android the check-in is 9 AM there after the clocks change, and is planned again in another time zone', async () => {
  Platform.OS = 'android';
  const planned = [daily(), checkIn('2027-03-15')]; // the clocks change on the 14th
  await device.arrange(planned);
  const when = () => (mockPhone.scheduled.get('check-in')!.trigger.date as Date).toISOString();
  expect(when()).toBe('2027-03-15T13:00:00.000Z');
  setZone('Asia/Kolkata');
  await device.arrange(planned);
  expect(when()).toBe('2027-03-15T03:30:00.000Z');
  expect(mockPhone.adds).toBe(4);
  expect(mockPhone.scheduled.size).toBe(2);
  expect(mockPhone.scheduled.get('daily')!.trigger).toMatchObject({ channelId: 'reminders' });
  expect(mockPhone.channels).toContainEqual(['reminders', 'Reminders']);
});

it('asks only when the system would, and never for badges', async () => {
  expect(await device.allow()).toBe(true);
  mockPhone.permission = { granted: false, canAskAgain: false };
  expect(await device.permission()).toBe('denied');
  expect(await device.allow()).toBe(false);
  expect(mockPhone.requested).toEqual([]);
  mockPhone.permission = { granted: false, canAskAgain: true };
  expect(await device.permission()).toBe('ask');
  await device.allow();
  expect(mockPhone.requested).toEqual([{ ios: { allowAlert: true, allowSound: true } }]);
});

it('gives a tap once, whether it started the app or came later', () => {
  const tap = (opens: unknown) => {
    mockPhone.last = { notification: { request: { content: { data: { opens } } } } };
  };
  const opened: string[] = [];
  tap('check-in');
  let stop = device.onTap((t) => opened.push(t));
  mockPhone.listener!(); // the same tap, told again
  expect(opened).toEqual(['check-in']);
  tap('diary');
  mockPhone.listener!();
  tap('https://example.com');
  mockPhone.listener!();
  stop();
  stop = device.onTap((t) => opened.push(t));
  stop();
  expect(opened).toEqual(['check-in', 'diary']);
  expect(mockPhone.listener).toBeNull();
});

it('shows one that comes while the app is open', async () => {
  expect(await mockPhone.handler!.handleNotification()).toMatchObject({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldSetBadge: false,
  });
});
