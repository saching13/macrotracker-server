import { ErrorText, GroupedList, Segmented } from '@macrotracker/native-ui';
import type { insights } from '@macrotracker/shared';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useInsights, useInsightsRange } from '../data/body-hooks';
import { usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { SyncNoticePage } from '../ui/sync-notice';
import { useToday } from '../ui/today';
import { useWeightUnit } from '../ui/weight';
import { shownWeeks } from './charts';
import {
  AveragesSection,
  EmptySection,
  EnergySection,
  LogFoodSection,
  OnTargetSection,
  SetUpSection,
  weekValues,
  WeekRow,
  WeightSection,
} from './sections';

const RANGES = [
  { value: 'days30', label: '30 Days' },
  { value: 'days90', label: '90 Days' },
  { value: 'year', label: 'Year' },
  { value: 'all', label: 'All' },
] as const satisfies readonly { value: insights.Range; label: string }[];

/** Food, expenditure and weight over time, and week by week. */
export function InsightsScreen() {
  const today = useToday();
  const plan = usePlan();
  const data = useInsights();
  const energy = useEnergy();
  const weight = useWeightUnit();
  const sections = useMemo(() => {
    const weeks = data ? shownWeeks(data) : [];
    return weeks.length > 0 ? [{ key: 'weeks', title: 'Weeks', data: weeks }] : [];
  }, [data]);
  const shown = useMemo(() => weekValues(sections[0]?.data ?? []), [sections]);
  if (plan && !plan.synced) return <SyncNoticePage />;
  if (!plan || !data) return <DataNotice />;

  const hasProfile = plan.profile !== null;
  const ate = data.avgIntake !== null;
  const parts = { data, today };
  return (
    <GroupedList
      sections={sections}
      keyOf={(w) => w.start}
      empty={null}
      header={
        <View style={styles.sections}>
          <RangeChoice />
          {hasProfile ? null : <SetUpSection />}
          {data.isEmpty ? (
            <EmptySection data={data} />
          ) : (
            // Another range is another chart: a day picked in the last one isn't kept.
            <View key={data.range} style={styles.sections}>
              <EnergySection {...parts} />
              {/* Without a profile there are no targets or trend, and the row above says so. */}
              {ate && (hasProfile || data.avgTarget !== null) ? <OnTargetSection data={data} /> : null}
              {hasProfile ? <WeightSection {...parts} /> : null}
              {ate ? <AveragesSection data={data} /> : <LogFoodSection />}
            </View>
          )}
        </View>
      }
      renderRow={(week) => (
        <WeekRow week={week} shown={shown} today={today} energy={energy} weight={weight} />
      )}
    />
  );
}

/** Kept in the account, so it's the same on every phone. */
function RangeChoice() {
  const saved = useInsightsRange();
  const { setInsightsRange } = useActions();
  /** Shown while it's being saved. */
  const [picked, setPicked] = useState<insights.Range | null>(null);
  const [error, setError] = useState<string | null>(null);
  const choose = async (range: insights.Range) => {
    setPicked(range);
    setError(null);
    try {
      await setInsightsRange(range);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The range couldn’t be saved.');
    }
    // Unless another was picked meanwhile.
    setPicked((now) => (now === range ? null : now));
  };
  return (
    <View style={styles.range}>
      <Segmented name="Range" options={RANGES} value={picked ?? saved} onChange={(r) => void choose(r)} />
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  sections: { gap: 24 },
  range: { gap: 8 },
});
