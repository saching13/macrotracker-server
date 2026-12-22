import {
  AppText,
  BarChart,
  Icon,
  ListRow,
  Loading,
  Page,
  Section,
  Segmented,
  useAppTheme,
} from '@macrotracker/native-ui';
import { useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel } from '../../history/feed';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';
import { overview, trend } from '../compute';
import { useStatsData } from '../use-stats';
import {
  HEADER_METRICS,
  HEADER_WEEKS,
  type HeaderMetric,
  enumLabel,
  headerRange,
  trendBars,
  volumeText,
  weekFigure,
  weekStrip,
} from '../view';

const METRICS = HEADER_METRICS.map((value) => ({ value, label: enumLabel(value) }));
const NOTHING: Record<HeaderMetric, string> = { duration: 'workout time', volume: 'volume', reps: 'reps' };

/**
 * The Progress tab: the weekly chart, the last 7 days, and the way into the
 * rest. All of it is the shared statistics over the phone's database, so it
 * works offline and matches the server.
 */
export function ProgressScreen() {
  const { snap } = useLiveWorkout();
  const focused = useIsFocused();
  const data = useStatsData(snap, focused);
  const router = useRouter();
  const today = localDateOf(useNow(focused, 60_000));
  const [metric, setMetric] = useState<HeaderMetric>('duration');
  const unit = snap?.prefs.unit ?? 'kg';

  const ov = useMemo(() => (data ? overview(data, today) : null), [data, today]);
  const bars = useMemo(
    () =>
      data
        ? trendBars(trend(data, metric, 'week', headerRange(today, data.ctx.weekStart)), metric, unit)
        : [],
    [data, metric, today, unit],
  );
  if (!snap || !data || !ov) return <Loading />;

  const label = enumLabel(metric);
  return (
    <Page>
      <Section>
        <View style={styles.chart}>
          <AppText variant="title2">{weekFigure(ov.this_week, metric, unit)}</AppText>
          <Segmented name="Chart" options={METRICS} value={metric} onChange={setMetric} />
          {bars.some((b) => b.value > 0) ? (
            <BarChart bars={bars} label={`${label} per week, last ${bars.length} weeks`} />
          ) : (
            <AppText variant="subheadline" color="secondaryLabel">
              {`No ${ov.total_workouts === 0 ? 'workouts' : NOTHING[metric]} in the last ${HEADER_WEEKS} weeks.`}
            </AppText>
          )}
        </View>
      </Section>
      <Section title="Last 7 Days">
        <View style={styles.strip}>
          {weekStrip(ov).map((d) => (
            <Day key={d.date} {...d} label={dayLabel(d.date, today)} />
          ))}
        </View>
        <ListRow title="Streak" value={ov.streak_weeks === 1 ? '1 week' : `${ov.streak_weeks} weeks`} />
      </Section>
      <Section>
        <ListRow title="Muscles" onPress={() => router.push('/muscles')} />
        <ListRow title="Statistics" onPress={() => router.push('/statistics')} />
        {moduleOn(snap.prefs, 'body') ? (
          <ListRow title="Measurements" onPress={() => router.push('/measures')} />
        ) : null}
        {moduleOn(snap.prefs, 'photos') ? (
          <ListRow title="Photos" onPress={() => router.push('/photos')} />
        ) : null}
        <ListRow title="Reports" onPress={() => router.push('/report')} />
      </Section>
      <Section title="All Time">
        <ListRow title="Total Workouts" value={String(ov.total_workouts)} />
        <ListRow title="Lifetime Volume" value={volumeText(ov.lifetime.volume_kg, unit)} />
      </Section>
    </Page>
  );
}

/** A day of the strip: its letter over a circle, checked when trained; today's has an outline. */
function Day({
  letter,
  trained,
  today,
  label,
}: {
  letter: string;
  trained: boolean;
  today: boolean;
  label: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}${today ? ', today' : ''}: ${trained ? 'trained' : 'rest'}`}
      style={styles.day}
    >
      <AppText variant="caption" color={today ? 'label' : 'secondaryLabel'} maxFontSizeMultiplier={1.6}>
        {letter}
      </AppText>
      <View
        style={[
          styles.circle,
          { backgroundColor: trained ? colors.tintFill : colors.fill },
          today ? { borderWidth: 2, borderColor: colors.label } : null,
        ]}
      >
        {trained ? <Icon name="check" size={16} color={colors.onTint} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { padding: 16, gap: 12 },
  strip: { flexDirection: 'row', paddingHorizontal: 8, paddingVertical: 12 },
  day: { flex: 1, alignItems: 'center', gap: 6 },
  circle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
