import { AppText, GroupedList, ListRow, notify, Section, SwitchRow } from '@macrotracker/native-ui';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useLikelyPartialDays, usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import type { PartialDay } from '../data/types';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { dateLabel } from '../ui/format';
import { useToday } from '../ui/today';
import { ExpenditureRow } from './expenditure-row';
import { SyncNoticePage } from '../ui/sync-notice';
import { expenditureText } from './words';

/** The listed days, and those just counted again: a switch turned off by mistake must not go away. */
export function withSwitchedOff(
  days: readonly PartialDay[],
  switchedOff: readonly PartialDay[],
): readonly PartialDay[] {
  const listed = new Set(days.map((d) => d.date));
  const kept = switchedOff.filter((d) => !listed.has(d.date));
  return kept.length === 0 ? days : [...days, ...kept].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Every day that looks partly logged, each with a switch to leave it out of the estimate. */
export function PartialDaysScreen() {
  const today = useToday();
  const energy = useEnergy();
  const { setPartialDay } = useActions();
  const view = usePlan();
  const days = useLikelyPartialDays(null);
  const [switchedOff, setSwitchedOff] = useState<readonly PartialDay[]>([]);
  const [changed, setChanged] = useState(false);
  const estimate = view?.replay?.estimate;
  // The new figure is above the switch, where a screen reader isn't.
  useAnnounce(changed && estimate ? `Expenditure: ${expenditureText(estimate, energy)}` : null);
  if (!view || !days) return <DataNotice />;
  if (!view.synced) return <SyncNoticePage />;

  const leaveOut = async (day: PartialDay, out: boolean) => {
    if (!out) setSwitchedOff((all) => [...all.filter((d) => d.date !== day.date), { ...day, marked: false }]);
    try {
      await setPartialDay(day.date, out);
      setChanged(true);
    } catch (e) {
      notify('Couldn’t Change This Day', e instanceof Error ? e.message : String(e));
    }
  };
  const shown = withSwitchedOff(days, switchedOff);
  return (
    <GroupedList
      sections={shown.length === 0 ? [] : [{ key: 'days', title: 'Days', data: shown }]}
      keyOf={(d) => d.date}
      header={
        <Section
          title="Estimate"
          footer="These days have much less food than the days around them. If one wasn’t fully logged, leave it out of the estimate. It still shows in the Diary."
        >
          {estimate ? (
            <ExpenditureRow estimate={estimate} />
          ) : (
            <ListRow title="No estimate yet" subtitle="It starts with your first weigh-in" />
          )}
        </Section>
      }
      empty={
        <AppText color="secondaryLabel" style={styles.empty}>
          No days look partly logged.
        </AppText>
      }
      renderRow={(d) => (
        <SwitchRow
          title={`Leave out ${dateLabel(d.date, today)}`}
          subtitle={`${energy.format(d.kcal)} ${energy.unit} logged`}
          value={d.marked}
          onChange={(out) => void leaveOut(d, out)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({ empty: { paddingHorizontal: 16 } });
