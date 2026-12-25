// Not from 'expo-notifications' itself: its index also loads what registers the phone for push.
import { cancelScheduledNotificationAsync } from 'expo-notifications/build/cancelScheduledNotificationAsync';
import { getAllScheduledNotificationsAsync } from 'expo-notifications/build/getAllScheduledNotificationsAsync';
import { AndroidImportance } from 'expo-notifications/build/NotificationChannelManager.types';
import {
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-notifications/build/NotificationPermissions';
import {
  type NotificationTriggerInput,
  SchedulableTriggerInputTypes,
} from 'expo-notifications/build/Notifications.types';
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  getLastNotificationResponse,
} from 'expo-notifications/build/NotificationsEmitter';
import { setNotificationHandler } from 'expo-notifications/build/NotificationsHandler';
import { scheduleNotificationAsync } from 'expo-notifications/build/scheduleNotificationAsync';
import { setNotificationChannelAsync } from 'expo-notifications/build/setNotificationChannelAsync';
import { Platform } from 'react-native';
import type { Planned, ReminderId, ReminderTarget } from './plan';

/** `ask`: nobody has answered yet, so the system would still ask. */
export type Permission = 'granted' | 'ask' | 'denied';

export interface ReminderDevice {
  permission: () => Promise<Permission>;
  /** Asks, if the system still does; whether reminders may show. */
  allow: () => Promise<boolean>;
  /**
   * Makes the phone's reminders these: adds or replaces what's new or
   * different, and cancels the others, but for those in `leave`.
   */
  arrange: (planned: readonly Planned[], leave?: readonly ReminderId[]) => Promise<void>;
  /** Each tap once, also the one that started the app. Returns how to stop. */
  onTap: (open: (target: ReminderTarget) => void) => () => void;
}

const IDS: readonly ReminderId[] = ['daily', 'check-in'];
const CHANNEL = 'reminders';

// One that comes while the app is open shows as well.
setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Android's channel, which must be there before it asks. Nothing elsewhere. */
const channel = () =>
  setNotificationChannelAsync(CHANNEL, { name: 'Reminders', importance: AndroidImportance.DEFAULT });

const parts = (p: Planned) => {
  const [hour, minute] = p.time.split(':').map(Number) as [number, number];
  const [year, month, day] = (p.date ?? '').split('-').map(Number) as [number, number, number];
  return { year, month, day, hour, minute };
};

function trigger(p: Planned): NotificationTriggerInput {
  const { year, month, day, hour, minute } = parts(p);
  if (p.date === null) {
    return { type: SchedulableTriggerInputTypes.DAILY, hour, minute, channelId: CHANNEL };
  }
  // iOS keeps to the clock wherever the phone goes. Android knows only moments.
  return Platform.OS === 'ios'
    ? { type: SchedulableTriggerInputTypes.CALENDAR, year, month, day, hour, minute, repeats: false }
    : {
        type: SchedulableTriggerInputTypes.DATE,
        date: new Date(year, month - 1, day, hour, minute),
        channelId: CHANNEL,
      };
}

/** Changes with anything that makes the planned one wrong, the time zone too. */
function versionOf(p: Planned): string {
  const { year, month, day, hour, minute } = parts(p);
  const zone =
    p.date === null ? new Date().getTimezoneOffset() : new Date(year, month - 1, day, hour, minute).getTime();
  return JSON.stringify([p, zone]);
}

async function arrange(planned: readonly Planned[], leave: readonly ReminderId[]): Promise<void> {
  const there = new Map(
    (await getAllScheduledNotificationsAsync()).map((n) => [n.identifier, n.content.data?.version]),
  );
  const add: Planned[] = [];
  for (const id of IDS) {
    if (leave.includes(id)) continue;
    const p = planned.find((x) => x.id === id);
    if (p) {
      if (there.get(id) !== versionOf(p)) add.push(p);
    } else if (there.has(id)) await cancelScheduledNotificationAsync(id);
  }
  if (add.length === 0 || !(await getPermissionsAsync()).granted) return;
  await channel();
  for (const p of add) {
    await scheduleNotificationAsync({
      identifier: p.id,
      content: {
        title: p.title,
        body: p.body,
        sound: true,
        data: { opens: p.opens, version: versionOf(p) },
      },
      trigger: trigger(p),
    });
  }
}

/** One at a time, so that signing out during a plan cancels what it made. */
let last: Promise<void> = Promise.resolve();

export const reminderDevice: ReminderDevice = {
  async permission() {
    const { granted, canAskAgain } = await getPermissionsAsync();
    return granted ? 'granted' : canAskAgain ? 'ask' : 'denied';
  },
  async allow() {
    await channel();
    const now = await getPermissionsAsync();
    if (now.granted || !now.canAskAgain) return now.granted;
    return (await requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } })).granted;
  },
  arrange(planned, leave = []) {
    const mine = last.then(() => arrange(planned, leave));
    last = mine.catch(() => undefined);
    return mine;
  },
  onTap(open) {
    // The system keeps the last tap until it's cleared, whether or not anyone was listening.
    const take = () => {
      const tap = getLastNotificationResponse();
      if (!tap) return;
      clearLastNotificationResponse();
      const to = tap.notification.request.content.data?.opens;
      if (to === 'diary' || to === 'check-in') open(to);
    };
    const listening = addNotificationResponseReceivedListener(take);
    take();
    return () => listening.remove();
  },
};
