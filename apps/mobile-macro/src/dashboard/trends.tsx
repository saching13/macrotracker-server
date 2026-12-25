import {
  type ChartPointView,
  Icon,
  LineChart,
  ListRow,
  RowContent,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { addDays } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import type { PlanView } from '../data/plan';
import { useWeights } from '../data/plan-hooks';
import { useEnergy } from '../ui/energy';
import { dateLabel } from '../ui/format';
import { useMacroColors } from '../ui/macro-colors';
import { useWeightUnit } from '../ui/weight';
import { SyncNotice } from '../ui/sync-notice';

/** The weight trend and the expenditure over the last seven days. */
export function Trends({ plan, today }: { plan: PlanView; today: string }) {
  const router = useRouter();
  const weight = useWeightUnit();
  const energy = useEnergy();
  const { calories } = useMacroColors();
  const newest = useWeights()?.find((w) => w.local_date <= today);
  const from = addDays(today, -6);
  const days = plan.replay?.days.filter((d) => d.date >= from) ?? [];

  if (!plan.synced) {
    return (
      <Section title="Trends">
        <SyncNotice />
      </Section>
    );
  }
  if (!newest) {
    return (
      <Section title="Trends">
        <ListRow title="Log Weight" tone="tint" onPress={() => router.navigate('/log-weight')} />
        <InsightsRow />
      </Section>
    );
  }
  if (days.length === 0) {
    // Without a profile there's nothing to work a trend out from.
    return (
      <Section title="Trends">
        <ListRow
          title="Weight"
          value={weight.format(newest.weight_kg)}
          onPress={() => router.navigate('/body')}
        />
        <InsightsRow />
      </Section>
    );
  }
  return (
    <Section title="Trends">
      <TrendRow
        title="Weight Trend"
        points={days.map((d) => ({ key: d.date, value: d.trendKg }))}
        format={weight.format}
        onPress={() => router.navigate('/body')}
      />
      <TrendRow
        title="Expenditure"
        points={days.map((d) => ({ key: d.date, value: d.expenditureKcal }))}
        format={(kcal) => `${energy.format(kcal)} ${energy.unit}`}
        color={calories.fill}
        onPress={() => router.navigate('/strategy')}
      />
      <InsightsRow />
    </Section>
  );
}

function InsightsRow() {
  const router = useRouter();
  // `navigate`, not `push`: a double tap opens one.
  return <ListRow title="Insights" onPress={() => router.navigate('/insights')} />;
}

/** A row with its newest value and a line under it: one button, with the line's two ends in words. */
function TrendRow({
  title,
  points,
  format,
  color,
  onPress,
}: {
  title: string;
  points: readonly ChartPointView[];
  format: (value: number) => string;
  color?: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const first = points[0]!;
  const value = format(points.at(-1)!.value);
  const since = points.length > 1 ? `, from ${format(first.value)} on ${dateLabel(first.key)}` : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${value}${since}`}
      onPress={onPress}
      style={({ pressed }) => (pressed ? { backgroundColor: colors.fill } : null)}
    >
      <RowContent
        title={title}
        value={value}
        accessory={<Icon name="chevron" size={14} color={colors.tertiaryLabel} />}
      />
      <View style={styles.line}>
        <LineChart points={points} color={color} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { paddingHorizontal: 16, paddingBottom: 12 },
});
