import { useRouter, useSegments } from 'expo-router';
import { useEffect, useState } from 'react';
import { useLive } from '../data/hooks';
import { PLAN_TABLES, planView } from '../data/plan';
import { useDataState, useMacroData } from '../data/provider';
import { useDiaryDate } from '../log/diary-date';
import { readReminders } from '../prefs/prefs';
import { useSession } from '../session';
import { localDate } from '../time';
import { useToday } from '../ui/today';
import { onWidgetTap } from '../widget/device';
import { reminderDevice } from './device';
import { type Planned, plannedReminders, type ReminderId, type ReminderTarget } from './plan';
import { useReturns } from './settings';

/** Plans the reminders that are on, and opens what a tap on one, or on the widget, is for. Mounted for as long as the app runs. */
export function RemindersKeeper(): null {
  usePlanning();
  useTaps();
  return null;
}

const TABLES = ['prefs', ...PLAN_TABLES] as const;
interface Wanted {
  planned: Planned[];
  /** Not known yet: whatever is planned stays. */
  leave: ReminderId[];
}
const NONE: Wanted = { planned: [], leave: [] };

function usePlanning(): void {
  const { ready, signedIn } = useSession();
  const state = useDataState();
  const today = useToday();
  const returns = useReturns();
  const live = useLive(
    TABLES,
    (d): Wanted => {
      const prefs = readReminders(d.db);
      const plan = prefs.checkIn ? planView(d, today) : null;
      return {
        planned: plannedReminders(prefs, plan?.checkIn ?? null, new Date()),
        leave: plan && !plan.synced ? ['check-in'] : [],
      };
    },
    [today, returns],
  );
  // Null: nothing is known yet, which isn't the same as nothing wanted.
  const wanted = !ready ? null : !signedIn || state === 'other-account' ? NONE : live;
  const text = wanted && JSON.stringify(wanted);
  useEffect(() => {
    if (text === null) return;
    const { planned, leave } = JSON.parse(text) as Wanted;
    // If it couldn't be planned, the next start or return tries again.
    reminderDevice
      .arrange(planned, leave)
      .catch((e: unknown) => console.warn('reminders:', e instanceof Error ? e.message : e));
  }, [text, returns]);
}

function useTaps(): void {
  const router = useRouter();
  const [group, tab] = useSegments() as string[];
  const { ready, signedIn } = useSession();
  const data = useMacroData();
  const state = useDataState();
  const { goToToday } = useDiaryDate();
  const [tapped, setTapped] = useState<ReminderTarget | null>(null);
  useEffect(() => reminderDevice.onTap(setTapped), []);
  useEffect(() => onWidgetTap(() => setTapped('diary')), []);

  useEffect(() => {
    if (!tapped || !ready) return;
    // Signed out it leads to the sign-in form, and nowhere after that.
    if (!signedIn) return setTapped(null);
    // Whether a check-in is due is in the data.
    if (tapped === 'check-in' && state === 'loading') return;
    setTapped(null);
    // Closes what's over the tab. From another tab there's nothing to close, and the router wouldn't go.
    const show = (to: 'diary' | 'strategy') =>
      group === '(tabs)' && tab !== `(${to})` ? router.navigate(`/${to}`) : router.dismissTo(`/${to}`);
    if (tapped === 'diary') {
      goToToday();
      show('diary');
    } else if (data && planView(data, localDate(new Date())).checkIn?.isDue) {
      router.navigate('/check-in');
    } else {
      show('strategy');
    }
  }, [tapped, ready, signedIn, data, state, group, tab, goToToday, router]);
}
