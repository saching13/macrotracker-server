import { space, typography } from '@macrotracker/design-tokens';
import { addDays } from '@macrotracker/shared';
import { useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { Card, Orb, Screen, SectionHeader } from '../../ui';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';
import { overview, recovery, trainedDays, trend } from '../compute';
import { useStatsData } from '../use-stats';
import {
  BODY_MODES,
  type BodyMode,
  HEADER_METRICS,
  type HeaderMetric,
  frequencyShades,
  headerRange,
  hoursThisWeek,
  periodLabel,
  defaultReportDate,
  recoveryShades,
  trendBars,
  volumeShades,
  volumeText,
  weekStrip,
} from '../view';
import { BarChart, Segmented } from './charts';
import { BodyGraph, Divider, Figure, LinkRow } from './parts';

const BODY_EMPTY: Record<BodyMode, string> = {
  volume: 'No sets in the last 7 days.',
  frequency: 'No training days in the last 7 days.',
  recovery: 'Every muscle is fresh.',
};

/**
 * The Progress tab: the profile header (totals and the weekly chart), the
 * last 7 days with the body graph, and the way into exercises, the advanced
 * statistics and the reports. All of it is the shared statistics over the
 * phone's database, so it works offline and matches the server.
 */
export function ProgressScreen() {
  const { snap } = useLiveWorkout();
  const focused = useIsFocused();
  const data = useStatsData(snap, focused);
  const router = useRouter();
  const { colors } = useTheme();
  const nowMs = useNow(focused, 60_000);
  const today = localDateOf(nowMs);
  const nowIso = new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString();
  const [metric, setMetric] = useState<HeaderMetric>('duration');
  const [mode, setMode] = useState<BodyMode>('volume');
  const unit = snap?.prefs.unit ?? 'kg';

  const ov = useMemo(() => (data ? overview(data, today) : null), [data, today]);
  const bars = useMemo(
    () =>
      data
        ? trendBars(trend(data, metric, 'week', headerRange(today, data.ctx.weekStart)), metric, unit)
        : [],
    [data, metric, today, unit],
  );
  const shades = useMemo(() => {
    if (!data || !ov) return [];
    if (mode === 'volume') return volumeShades(ov);
    if (mode === 'frequency')
      return frequencyShades(trainedDays(data, { from: addDays(today, -6), to: today }), 7);
    return recoveryShades(recovery(data, nowIso));
  }, [data, ov, mode, today, nowIso]);

  if (!data || !ov) {
    return (
      <Screen title="Progress">
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Orb />
        </View>
      </Screen>
    );
  }

  const lastMonth = defaultReportDate('month', today);
  const lastYear = defaultReportDate('year', today);
  return (
    <Screen title="Progress">
      <Card>
        <View style={styles.pad}>
          <View style={styles.figures}>
            <Figure label="Workouts" value={String(ov.total_workouts)} />
            <Figure label="Lifetime volume" value={volumeText(ov.lifetime.volume_kg, unit)} />
          </View>
          <Text style={[typography.headline, { color: colors.label }]}>
            {hoursThisWeek(ov.this_week.duration_s)}
          </Text>
          <Segmented name="Chart" options={HEADER_METRICS} value={metric} onChange={setMetric} />
          <BarChart bars={bars} label={`${metric} per week, last ${bars.length} weeks`} />
        </View>
      </Card>

      <SectionHeader>Last 7 days</SectionHeader>
      <Card>
        <View style={styles.pad}>
          <View style={styles.strip} accessibilityLabel="Trained days">
            {weekStrip(ov).map((d) => (
              <View
                key={d.date}
                accessible
                accessibilityLabel={`${d.date}${d.today ? ', today' : ''}: ${d.trained ? 'trained' : 'rest'}`}
                style={[
                  styles.day,
                  { backgroundColor: d.trained ? colors.kcal : colors.tertiaryFill },
                  d.today && { borderWidth: 2, borderColor: colors.label },
                ]}
              >
                <Text style={[typography.footnote, { color: d.trained ? '#fff' : colors.secondaryLabel }]}>
                  {d.letter}
                </Text>
              </View>
            ))}
          </View>
          <Segmented name="Body graph" options={BODY_MODES} value={mode} onChange={setMode} />
          <BodyGraph shades={shades} empty={BODY_EMPTY[mode]} />
          {ov.streak_weeks > 0 ? (
            <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
              {ov.streak_weeks === 1 ? '1 week' : `${ov.streak_weeks} weeks`} in a row with a workout
            </Text>
          ) : null}
        </View>
      </Card>

      <SectionHeader>More</SectionHeader>
      <Card>
        <LinkRow
          icon="barbell-outline"
          title="Exercises"
          detail="Records, charts and history"
          onPress={() => router.push('/exercises')}
        />
        <Divider />
        <LinkRow
          icon="stats-chart-outline"
          title="Statistics"
          detail="Sets per muscle, distribution, main exercises"
          onPress={() => router.push('/statistics')}
        />
        <Divider />
        {snap && (moduleOn(snap.prefs, 'body') || moduleOn(snap.prefs, 'photos')) ? (
          <>
            <LinkRow
              icon="body-outline"
              title="Measures"
              detail={
                !moduleOn(snap.prefs, 'photos')
                  ? 'Body fat, lean mass, circumferences'
                  : !moduleOn(snap.prefs, 'body')
                    ? 'Progress photos'
                    : 'Body measurements and progress photos'
              }
              onPress={() => router.push('/measures')}
            />
            <Divider />
          </>
        ) : null}
        <LinkRow
          icon="calendar-outline"
          title="Monthly report"
          detail={periodLabel('month', lastMonth)}
          onPress={() => router.push({ pathname: '/report', params: { period: 'month', date: lastMonth } })}
        />
        <Divider />
        <LinkRow
          icon="trophy-outline"
          title="Year in review"
          detail={periodLabel('year', lastYear)}
          onPress={() => router.push({ pathname: '/report', params: { period: 'year', date: lastYear } })}
        />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.l, gap: space.m },
  figures: { flexDirection: 'row', gap: space.l },
  strip: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
