import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { WorkoutAlerts } from './live';
import type { RestTimer } from './rest';

/*
 * The rest timer on the phone: a local notification scheduled for the end
 * time (it fires with the screen locked, the app in the background, or the
 * app killed), haptics when the app is open, and on Android a "Resting"
 * notification on the lock screen while resting. That one is not sticky:
 * Android can't expire it at the end time, and with the app killed nothing
 * would take it down, so it can always be swiped away (the next launch
 * clears it too). Everything is best effort:
 * a phone that refuses notifications still gets the in-app timer and haptics.
 */

const END_ID = 'rest-end';
const ONGOING_ID = 'rest-ongoing';
const END_CHANNEL = 'rest';
const ONGOING_CHANNEL = 'rest-ongoing';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let setup: Promise<boolean> | null = null;

/** Channels (Android) and permission, once; resolves to whether notifications may show. */
function ready(): Promise<boolean> {
  setup ??= (async () => {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(END_CHANNEL, {
        name: 'Rest timer',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 300, 200, 300],
      });
      await Notifications.setNotificationChannelAsync(ONGOING_CHANNEL, {
        name: 'Resting (ongoing)',
        importance: Notifications.AndroidImportance.LOW,
        showBadge: false,
      });
    }
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  })().catch(() => false);
  return setup;
}

const quietly = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    () => undefined,
  );

const timeOf = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

async function cancelAll() {
  await quietly(Notifications.cancelScheduledNotificationAsync(END_ID));
  await quietly(Notifications.dismissNotificationAsync(ONGOING_ID));
}

export const deviceAlerts: WorkoutAlerts = {
  async restScheduled(t: RestTimer, exerciseTitle: string) {
    await cancelAll();
    if (!(await ready())) return;
    await quietly(
      Notifications.scheduleNotificationAsync({
        identifier: END_ID,
        content: { title: 'Rest is over', body: `Next: ${exerciseTitle}`, sound: true },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: t.endsAt,
          channelId: END_CHANNEL,
        },
      }),
    );
    if (Platform.OS === 'android') {
      await quietly(
        Notifications.scheduleNotificationAsync({
          identifier: ONGOING_ID,
          content: {
            title: 'Resting',
            body: `Until ${timeOf(t.endsAt)} · ${exerciseTitle}`,
            priority: Notifications.AndroidNotificationPriority.LOW,
          },
          trigger: { channelId: ONGOING_CHANNEL },
        }),
      );
    }
  },
  async restCancelled() {
    await cancelAll();
  },
  restOver() {
    void quietly(Notifications.dismissNotificationAsync(ONGOING_ID));
    void quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
  },
  setDone(pr: boolean) {
    void quietly(
      pr
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
    );
  },
};
