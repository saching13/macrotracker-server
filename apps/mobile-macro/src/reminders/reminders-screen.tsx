import { ErrorText, ListRow, Page, Section, SwitchRow } from '@macrotracker/native-ui';
import { useRef, useState } from 'react';
import type { MacroData } from '../data/macro-data';
import type { PlanView } from '../data/plan';
import { usePlan } from '../data/plan-hooks';
import { useMacroData } from '../data/provider';
import { TimePicker } from '../log/time-picker';
import type { Prefs } from '../prefs/prefs';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { formatDay, formatTime } from '../ui/format';
import { PermissionSection } from './permission-section';
import { CHECK_IN_TIME, plannedReminders } from './plan';
import { changeReminders, usePermission, useReminders } from './settings';

/** Settings › Reminders. They're made on this phone, and are this phone's own. */
export function RemindersScreen() {
  const data = useMacroData();
  const reminders = useReminders();
  const plan = usePlan();
  if (!data || !reminders || !plan) return <DataNotice />;
  return <Reminders data={data} reminders={reminders} plan={plan} />;
}

type Which = 'daily' | 'checkIn';

function Reminders({
  data,
  reminders,
  plan,
}: {
  data: MacroData;
  reminders: Prefs['reminders'];
  plan: PlanView;
}) {
  const { permission, allow } = usePermission();
  // On while the system asks; it goes back by itself if the answer is no.
  const [asking, setAsking] = useState<Which | null>(null);
  const busy = useRef(false);
  const [refused, setRefused] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useAnnounce(refused && permission === 'denied' ? 'Notifications are off for MacroTracker.' : null);

  const save = (change: Partial<Prefs['reminders']>) => {
    setError(null);
    try {
      changeReminders(data, change);
    } catch (e) {
      console.warn('reminders:', e instanceof Error ? e.message : e);
      setError('That couldn’t be saved. Check that this phone has some free space, then try again.');
    }
  };
  const turn = async (which: Which, on: boolean) => {
    if (busy.current) return;
    if (!on) return save({ [which]: false });
    busy.current = true;
    setAsking(which);
    try {
      const allowed = await allow();
      setRefused(!allowed);
      if (allowed) save({ [which]: true });
    } finally {
      busy.current = false;
      setAsking(null);
    }
  };

  return (
    <Page>
      {(refused && permission === 'denied') || reminders.daily || reminders.checkIn ? (
        <PermissionSection permission={permission} onAllow={() => void allow()} />
      ) : null}
      <ErrorText>{error}</ErrorText>
      <Section footer="Comes every day at the time you choose.">
        <SwitchRow
          title="Log Your Food"
          value={reminders.daily || asking === 'daily'}
          onChange={(on) => void turn('daily', on)}
        />
        {reminders.daily ? (
          <ListRow title="Time" value={formatTime(reminders.time)} onPress={() => setPicking(true)} />
        ) : null}
      </Section>
      <Section footer={checkInNote(reminders, plan)}>
        <SwitchRow
          title="Weekly Check-In"
          value={reminders.checkIn || asking === 'checkIn'}
          onChange={(on) => void turn('checkIn', on)}
        />
      </Section>
      {picking ? (
        <TimePicker
          time={reminders.time}
          onChange={(time) => save({ time })}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </Page>
  );
}

function checkInNote(reminders: Prefs['reminders'], { synced, checkIn }: PlanView): string {
  const time = formatTime(CHECK_IN_TIME);
  const always = `Comes at ${time} on your check-in day.`;
  if (!reminders.checkIn || !synced) return always;
  if (!checkIn) return `${always} There’s none to come until you have a program.`;
  const next = plannedReminders(reminders, checkIn, new Date()).find((p) => p.id === 'check-in');
  return next?.date
    ? `${always} The next one is ${formatDay(next.date)}.`
    : 'Your check-in is ready now. The next reminder comes a week after it.';
}
