import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, space, typography } from '@macrotracker/design-tokens';
import type { ReportPeriod } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { shortDate } from '../../history/feed';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Card, SectionHeader } from '../../ui';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { report } from '../compute';
import { useStatsData } from '../use-stats';
import {
  dayMonth,
  defaultReportDate,
  distributionRows,
  durationText,
  percentText,
  periodLabel,
  recordValueText,
  stepReport,
  volumeText,
} from '../view';
import { RECORD_LABEL } from '../../workout/derive';
import { BarChart, HBar } from './charts';
import { useOpenWorkout } from './open-workout';
import { Divider, Figure, LinkRow } from './parts';

/** The monthly report or the year in review, for any month or year back to the first workout. */
export function ReportScreen({ period, date: initial }: { period: ReportPeriod; date?: string }) {
  const { snap } = useLiveWorkout();
  const data = useStatsData(snap);
  const router = useRouter();
  const openWorkout = useOpenWorkout();
  const { colors } = useTheme();
  const today = localDateOf(Date.now());
  const [date, setDate] = useState(initial ?? defaultReportDate(period, today));
  const unit = snap?.prefs.unit ?? 'kg';
  const distance = snap?.prefs.distance ?? 'km';

  const first = useMemo(
    () =>
      data?.workouts.reduce<string | null>(
        (lo, w) => (lo === null || w.local_date < lo ? w.local_date : lo),
        null,
      ) ?? null,
    [data],
  );
  const r = useMemo(() => (data ? report(data, period, date) : null), [data, period, date]);

  const title = period === 'month' ? 'Monthly report' : 'Year in review';
  if (!snap?.loaded || !data || !r) return <Loading title={title} />;
  const prev = stepReport(period, date, -1, today, first);
  const next = stepReport(period, date, 1, today, first);
  const label = periodLabel(period, r.from);
  const before = periodLabel(period, r.previous.from);
  const rows = distributionRows(
    { from: r.from, to: r.to, muscles: r.muscles.current },
    { ...r.previous, muscles: r.muscles.previous },
  );
  const maxShare = Math.max(0, ...rows.flatMap((x) => [x.current, x.previous]));
  const typeOf = (id: string) => data.ctx.info(id).type;
  const step = (to: string | null, dir: 'Previous' | 'Next') => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${dir} ${period}`}
      accessibilityState={{ disabled: to === null }}
      disabled={to === null}
      onPress={() => to && setDate(to)}
      style={[styles.step, { opacity: to === null ? 0.3 : 1 }]}
    >
      <Ionicons
        name={dir === 'Previous' ? 'chevron-back' : 'chevron-forward'}
        size={24}
        color={colors.label}
      />
    </Pressable>
  );

  return (
    <StackPage title={title}>
      <View style={styles.stepper}>
        {step(prev, 'Previous')}
        <Text
          accessibilityRole="header"
          style={[typography.title, { color: colors.label, flex: 1, textAlign: 'center' }]}
        >
          {label}
        </Text>
        {step(next, 'Next')}
      </View>

      <Card>
        <View style={styles.pad}>
          <View style={styles.figures}>
            <Figure label="Workouts" value={String(r.totals.workouts)} />
            <Figure label="Duration" value={durationText(r.totals.duration_s)} />
          </View>
          <View style={styles.figures}>
            <Figure label="Volume" value={volumeText(r.totals.volume_kg, unit)} />
            <Figure label="Sets" value={String(r.totals.sets)} />
          </View>
          <Body secondary>
            {before}:{' '}
            {r.previous.totals.workouts === 1 ? '1 workout' : `${r.previous.totals.workouts} workouts`},{' '}
            {volumeText(r.previous.totals.volume_kg, unit)}
          </Body>
          {r.longest_streak_weeks > 0 ? (
            <Body secondary>
              Longest streak: {r.longest_streak_weeks === 1 ? '1 week' : `${r.longest_streak_weeks} weeks`}
            </Body>
          ) : null}
        </View>
      </Card>

      {period === 'year' ? (
        <>
          <SectionHeader>Workouts per month</SectionHeader>
          <Card>
            <View style={styles.pad}>
              <BarChart
                label="Workouts per month"
                bars={r.months.map((m) => ({
                  key: m.start,
                  label: periodLabel('month', m.start).slice(0, 3),
                  value: m.workouts,
                  text: m.workouts === 1 ? '1 workout' : `${m.workouts} workouts`,
                }))}
              />
              {r.busiest_month ? (
                <Body secondary>Busiest: {periodLabel('month', r.busiest_month)}</Body>
              ) : null}
            </View>
          </Card>
        </>
      ) : null}

      <SectionHeader>Workout days</SectionHeader>
      <Card>
        <View style={styles.pad}>
          <Body>
            {r.workout_days.length === 0 ? 'No workouts.' : r.workout_days.map((d) => dayMonth(d)).join(', ')}
          </Body>
        </View>
      </Card>

      <SectionHeader>{`Muscles vs ${before}`}</SectionHeader>
      <Card>
        <View style={styles.pad}>
          {rows.length === 0 ? (
            <Body secondary>No working sets.</Body>
          ) : (
            rows.map((x) => (
              <HBar
                key={x.muscle}
                label={x.label}
                fraction={maxShare > 0 ? x.current / maxShare : 0}
                previous={maxShare > 0 ? x.previous / maxShare : 0}
                text={`${percentText(x.current)} (was ${percentText(x.previous)})`}
              />
            ))
          )}
        </View>
      </Card>

      <SectionHeader>Personal records</SectionHeader>
      <Card>
        {r.prs.length === 0 ? (
          <View style={styles.pad}>
            <Body secondary>No records this {period}.</Body>
          </View>
        ) : (
          r.prs.map((p, i) => (
            <View key={`${p.workout_id}-${p.exercise_id}-${p.kind}`}>
              {i > 0 ? <Divider /> : null}
              <LinkRow
                title={p.title}
                detail={`${RECORD_LABEL[p.kind]} ${recordValueText(p.kind, p.value, typeOf(p.exercise_id), unit, distance)} · ${shortDate(p.local_date, today)}`}
                onPress={() => openWorkout(p.workout_id)}
              />
            </View>
          ))
        )}
      </Card>

      <SectionHeader>Top exercises</SectionHeader>
      <Card>
        {r.top_exercises.length === 0 ? (
          <View style={styles.pad}>
            <Body secondary>None.</Body>
          </View>
        ) : (
          r.top_exercises.map((m, i) => (
            <View key={m.exercise_id}>
              {i > 0 ? <Divider /> : null}
              <LinkRow
                title={m.title}
                detail={`${m.sessions === 1 ? '1 session' : `${m.sessions} sessions`} · ${m.sets} sets · ${volumeText(m.volume_kg, unit)}`}
                onPress={() => router.push({ pathname: '/exercises/[id]', params: { id: m.exercise_id } })}
              />
            </View>
          ))
        )}
      </Card>
    </StackPage>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.l, gap: space.s },
  figures: { flexDirection: 'row', gap: space.l },
  stepper: { flexDirection: 'row', alignItems: 'center', marginBottom: space.m },
  step: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
