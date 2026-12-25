import {
  AppText,
  type ChartAxis,
  HBar,
  Icon,
  ListRow,
  ProgressBar,
  RowContent,
  Section,
  SeriesChart,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import type { insights } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { routes } from '../navigation/routes';
import { type Energy, useEnergy } from '../ui/energy';
import { dateLabel, formatNumber, wholeNumber } from '../ui/format';
import { useMacroColors } from '../ui/macro-colors';
import { type WeightUnit, useWeightUnit } from '../ui/weight';
import { averageRows, countDays, energyChart, weekTitle, weightChart } from './charts';

/* The parts of Insights. Each says in words what it draws. */

interface Props {
  data: insights.InsightsData;
  today: string;
}

const RANGE_TEXT: Record<insights.Range, string> = {
  days30: 'last 30 days',
  days90: 'last 90 days',
  year: 'last 365 days',
  all: 'all days',
};

const ENERGY_AXIS: ChartAxis = { text: wholeNumber, minStep: 1 };
const WEIGHT_AXIS: ChartAxis = { text: (v) => formatNumber(v, 2), minStep: 0.1 };

export function EnergySection({ data, today }: Props) {
  const energy = useEnergy();
  const { hex } = useAppTheme();
  const { calories } = useMacroColors();
  const { weekly, series, ...chart } = useMemo(() => {
    const made = energyChart(data, today, energy);
    const colors: Record<string, string> = {
      eaten: calories.fill,
      target: hex.secondaryLabel,
      expenditure: hex.label,
    };
    return { ...made, series: made.series.map((s) => ({ ...s, color: colors[s.key] })) };
  }, [data, today, energy, calories, hex]);
  return (
    <Section
      title="Energy"
      footer={
        weekly
          ? 'Each bar is a week’s average, over the days you logged. Today counts once it’s over.'
          : 'Today counts once it’s over.'
      }
    >
      <View style={styles.card}>
        <SeriesChart
          testID="energy-chart"
          label={`Energy, ${weekly ? 'weekly averages, ' : ''}${RANGE_TEXT[data.range]}`}
          {...chart}
          series={series}
          axis={ENERGY_AXIS}
          height={180}
        />
      </View>
    </Section>
  );
}

/** From the most to the least like a hit: a check on full, a dash on pale, an empty ring. */
const CLOSENESS = [
  { key: 'onTarget', title: 'Within 10%' },
  { key: 'near', title: '10–25% Off' },
  { key: 'off', title: 'Over 25% Off' },
] as const;

export function OnTargetSection({ data }: Pick<Props, 'data'>) {
  const router = useRouter();
  const { calories } = useMacroColors();
  const count = countDays(data);
  if (count.all === 0) {
    return (
      <Section title="On Target">
        {data.days.some((d) => d.target !== null) ? (
          <AppText color="secondaryLabel" style={styles.card}>
            No finished day has both food and a calorie target yet.
          </AppText>
        ) : (
          <ListRow
            title="Set Up Targets"
            subtitle="See how close you come each day"
            onPress={() => router.navigate('/strategy')}
          />
        )}
      </Section>
    );
  }
  return (
    <Section title="On Target" footer="How close each day’s calories came to its target.">
      {CLOSENESS.map(({ key, title }) => {
        const value = `${wholeNumber(count[key])} of ${wholeNumber(count.all)} ${count.all === 1 ? 'day' : 'days'}`;
        return (
          <View key={key} testID={`on-target-${key}`} accessible accessibilityLabel={`${title}: ${value}`}>
            <View style={styles.closeness}>
              <Mark kind={key} />
              <View style={styles.grow}>
                <RowContent title={title} value={value} />
              </View>
            </View>
            <View style={styles.share}>
              <ProgressBar share={count[key] / count.all} color={calories.fill} height={6} />
            </View>
          </View>
        );
      })}
    </Section>
  );
}

function Mark({ kind }: { kind: insights.Adherence }) {
  const { colors } = useAppTheme();
  const { calories } = useMacroColors();
  const look = {
    onTarget: { backgroundColor: calories.fill },
    near: { backgroundColor: calories.tint, borderWidth: 2, borderColor: calories.fill },
    off: { borderWidth: 2, borderColor: colors.secondaryLabel },
  }[kind];
  return (
    <View style={[styles.mark, look]}>
      {kind === 'onTarget' ? <Icon name="check" size={13} color={calories.onFill} /> : null}
      {kind === 'near' ? <View style={[styles.dash, { backgroundColor: colors.label }]} /> : null}
    </View>
  );
}

export function WeightSection({ data, today }: Props) {
  const router = useRouter();
  const weight = useWeightUnit();
  const { hex } = useAppTheme();
  const { series, ...chart } = useMemo(() => {
    const made = weightChart(data, today, weight);
    return {
      ...made,
      series: made.series.map((s) => ({ ...s, color: s.kind === 'line' ? hex.tint : hex.secondaryLabel })),
    };
  }, [data, today, weight, hex]);
  const first = data.days.find((d) => d.engine !== null);
  const last = data.days.findLast((d) => d.engine !== null)?.engine;
  if (!first || !last) {
    return (
      <Section title="Weight">
        <ListRow
          title="Log Weight"
          subtitle="See your weight trend and expenditure"
          // `navigate`, not `push`: a double tap opens one.
          onPress={() => router.navigate('/log-weight')}
        />
      </Section>
    );
  }
  const now = weight.format(last.trendKg);
  const change =
    data.trendChangeKg === null
      ? null
      : `${weight.change(data.trendChangeKg)} since ${dateLabel(first.date, today)}`;
  return (
    <Section title="Weight">
      <View style={[styles.card, styles.weight]}>
        <View accessible accessibilityLabel={['Trend weight now: ' + now, change].filter(Boolean).join(', ')}>
          <AppText variant="title2">{now}</AppText>
          <AppText variant="footnote" color="secondaryLabel">
            {['Trend weight now', change].filter(Boolean).join(' · ')}
          </AppText>
        </View>
        <SeriesChart
          testID="weight-chart"
          label={`Weight, ${RANGE_TEXT[data.range]}`}
          {...chart}
          series={series}
          axis={WEIGHT_AXIS}
        />
      </View>
    </Section>
  );
}

export function AveragesSection({ data }: Pick<Props, 'data'>) {
  const energy = useEnergy();
  const macro = useMacroColors();
  const rows = averageRows(data, energy);
  const logged = data.days.filter((d) => d.intake !== null).length;
  const over =
    logged === 1 ? 'Over the one day you logged.' : `A day, over the ${wholeNumber(logged)} you logged.`;
  return (
    <Section
      title="Average Macros"
      footer={data.avgTarget === null ? over : `${over} The thin bar is the target.`}
    >
      <View style={styles.averages}>
        {rows.map((r) => (
          <HBar
            key={r.key}
            label={r.title}
            text={r.text}
            fraction={r.eaten}
            previous={r.target ?? undefined}
            color={macro[r.color].fill}
          />
        ))}
      </View>
    </Section>
  );
}

/** In place of what's counted from food. */
export function LogFoodSection() {
  const router = useRouter();
  return (
    <Section>
      <ListRow
        title="Log Food"
        subtitle="See your averages and how close you come to your target. Today counts once it’s over."
        onPress={() => router.navigate(routes.logFood())}
      />
    </Section>
  );
}

export function SetUpSection() {
  const router = useRouter();
  return (
    <Section>
      <ListRow
        title="Set Up Your Plan"
        subtitle="See your weight trend, expenditure and targets"
        onPress={() => router.navigate('/setup')}
      />
    </Section>
  );
}

export function EmptySection({ data }: Pick<Props, 'data'>) {
  const router = useRouter();
  return (
    <Section>
      <View style={[styles.card, styles.empty]}>
        <AppText>
          {data.days.length === 0 ? 'No insights yet.' : 'Nothing to show in this range yet.'}
        </AppText>
        <AppText variant="subheadline" color="secondaryLabel">
          They come from the food you log and your weigh-ins. Today’s food counts once the day is over.
        </AppText>
      </View>
      <ListRow title="Log Food" tone="tint" onPress={() => router.navigate(routes.logFood())} />
      <ListRow title="Log Weight" tone="tint" onPress={() => router.navigate('/log-weight')} />
    </Section>
  );
}

const WEEK_VALUES = ['avgIntakeKcal', 'avgTargetKcal', 'avgExpenditureKcal', 'trendChangeKg'] as const;
export type WeekValue = (typeof WEEK_VALUES)[number];

/** The values any of these weeks has: without a plan, only what was eaten. */
export const weekValues = (weeks: readonly insights.InsightsWeek[]): readonly WeekValue[] =>
  WEEK_VALUES.filter((key) => key === 'avgIntakeKcal' || weeks.some((w) => w[key] !== null));

export function WeekRow({
  week,
  shown,
  today,
  energy,
  weight,
}: {
  week: insights.InsightsWeek;
  /** From `weekValues`, so that every week has the same columns. */
  shown: readonly WeekValue[];
  today: string;
  energy: Energy;
  weight: WeightUnit;
}) {
  const stacked = useLargeText();
  const kcal = (v: number | null) => (v === null ? null : `${energy.format(v)} ${energy.unit}`);
  const all = [
    { key: 'avgIntakeKcal', title: 'Eaten', text: kcal(week.avgIntakeKcal) },
    { key: 'avgTargetKcal', title: 'Target', text: kcal(week.avgTargetKcal) },
    { key: 'avgExpenditureKcal', title: 'Expenditure', text: kcal(week.avgExpenditureKcal) },
    {
      key: 'trendChangeKg',
      title: 'Trend',
      text: week.trendChangeKg === null ? null : weight.change(week.trendChangeKg),
    },
  ] as const;
  const values = all.filter((v) => shown.includes(v.key));
  const title = weekTitle(week.start, today);
  const days = week.daysInRange;
  const logged =
    days === 0 ? 'Started today' : `${week.loggedDays} of ${days} ${days === 1 ? 'day' : 'days'} logged`;
  return (
    <View
      testID={`week-${week.start}`}
      accessible
      accessibilityLabel={[title, logged, ...values.map((v) => `${v.title} ${v.text ?? 'none'}`)].join(', ')}
      style={styles.week}
    >
      <View>
        <AppText>{title}</AppText>
        <AppText variant="subheadline" color="secondaryLabel">
          {logged}
        </AppText>
      </View>
      <View testID={`week-${week.start}-values`} style={stacked ? styles.stacked : styles.values}>
        {values.map((v) => (
          <View key={v.title} style={stacked ? styles.pair : styles.grow}>
            <AppText variant="caption" color="secondaryLabel">
              {v.title}
            </AppText>
            <AppText variant="footnote" style={styles.figures}>
              {v.text ?? '–'}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16 },
  weight: { gap: 12 },
  empty: { gap: 4 },
  grow: { flex: 1 },
  closeness: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16 },
  share: { paddingHorizontal: 16, paddingBottom: 12 },
  mark: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dash: { width: 10, height: 2, borderRadius: 1 },
  averages: { paddingHorizontal: 16, paddingVertical: 6 },
  week: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  values: { flexDirection: 'row', gap: 8 },
  stacked: { flexDirection: 'column', gap: 6 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  figures: { fontVariant: ['tabular-nums'] },
});
