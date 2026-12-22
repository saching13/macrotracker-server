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
  useLargeText,
} from '@macrotracker/native-ui';
import { type ReportPeriod, workoutTotals } from '@macrotracker/shared';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { calendarMonth, monthOf } from '../../history/calendar';
import { dayLabel, shortDate } from '../../history/feed';
import { MonthGrid } from '../../history/ui/month-grid';
import { RECORD_LABEL } from '../../workout/derive';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { firstWorkoutDate, report } from '../compute';
import { useStatsData } from '../use-stats';
import {
  defaultReportDate,
  distributionRows,
  durationText,
  periodLabel,
  recordValueText,
  reportDay,
  stepReport,
  volumeText,
} from '../view';
import { useOpenWorkout } from './open-workout';
import { ShareBars } from './parts';

const PERIODS = [
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const;

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * The report of a month or a year, back to the first workout. It opens on
 * the period and date given, or on the last full month (or year), or this
 * one when the first workout was in it.
 */
export function ReportScreen({
  period: initialPeriod,
  date: initialDate,
}: {
  period: ReportPeriod;
  date?: string;
}) {
  const { snap } = useLiveWorkout();
  const data = useStatsData(snap, useIsFocused());
  const router = useRouter();
  const openWorkout = useOpenWorkout();
  const large = useLargeText();
  const today = localDateOf(Date.now());
  const [period, setPeriod] = useState(initialPeriod);
  /** The date asked for or stepped to; none until then. */
  const [chosen, setDate] = useState(() =>
    initialDate ? reportDay(initialPeriod, initialDate, today) : null,
  );
  /** A day with no workout, or with several to choose from. */
  const [day, setDay] = useState<string | null>(null);
  const unit = snap?.prefs.unit ?? 'kg';
  const distance = snap?.prefs.distance ?? 'km';

  const first = useMemo(() => (data ? firstWorkoutDate(data) : null), [data]);
  const date = chosen ?? reportDay(initialPeriod, defaultReportDate(initialPeriod, today, first), today);
  const r = useMemo(() => (data ? report(data, period, date) : null), [data, period, date]);
  const cal = useMemo(() => {
    if (!data || period !== 'month') return null;
    // The report counts the live workout, and the calendar only finished ones.
    const workouts = data.workouts.map((w) => (w.ended_at ? w : { ...w, ended_at: w.started_at }));
    return calendarMonth(workouts, data.ctx, monthOf(date), data.ctx.weekStart, today);
  }, [data, period, date, today]);

  const title = <Stack.Screen options={{ title: 'Reports' }} />;
  if (!data || !r) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }

  // The date stays, so a month switched to its year and back is the same month.
  const switchTo = (p: ReportPeriod) => {
    setPeriod(p);
    setDay(null);
  };
  const stepTo = (d: string) => {
    setDate(reportDay(period, d, today));
    setDay(null);
  };
  const label = periodLabel(period, r.from);
  const before = periodLabel(period, r.previous.from);
  const past = r.previous.totals;
  const shares = distributionRows(
    { from: r.from, to: r.to, muscles: r.muscles.current },
    { ...r.previous, muscles: r.muscles.previous },
  );
  const compare = r.muscles.previous.length > 0;
  const on = (d: string) => data.workouts.filter((w) => w.local_date === d);
  const pickDay = (d: string) => {
    const [only, ...more] = on(d);
    if (only && more.length === 0) {
      setDay(null);
      openWorkout(only.id);
    } else setDay(d === day ? null : d);
  };
  const step = (delta: -1 | 1) => {
    const to = stepReport(period, date, delta, today, first);
    return (
      <Arrow
        label={`${delta === 1 ? 'Next' : 'Previous'} ${period}`}
        back={delta === -1}
        onPress={to === null ? null : () => stepTo(to)}
      />
    );
  };

  const name = (
    <AppText variant="headline" accessibilityRole="header" style={large ? styles.above : styles.label}>
      {label}
    </AppText>
  );
  return (
    <>
      {title}
      <Page>
        <Segmented name="Period" options={PERIODS} value={period} onChange={switchTo} />
        <View testID="stepper" style={[styles.stepper, large ? styles.stacked : null]}>
          {large ? name : null}
          {step(-1)}
          {large ? null : name}
          {step(1)}
        </View>

        <Section>
          <ListRow
            title="Workouts"
            value={String(r.totals.workouts)}
            subtitle={`${before}: ${past.workouts}`}
          />
          <ListRow
            title="Duration"
            value={durationText(r.totals.duration_s)}
            subtitle={`${before}: ${durationText(past.duration_s)}`}
          />
          <ListRow
            title="Volume"
            value={volumeText(r.totals.volume_kg, unit)}
            subtitle={`${before}: ${volumeText(past.volume_kg, unit)}`}
          />
          <ListRow title="Sets" value={String(r.totals.sets)} subtitle={`${before}: ${past.sets}`} />
          {r.longest_streak_weeks > 0 ? (
            <ListRow title="Longest Streak" value={count(r.longest_streak_weeks, 'week')} />
          ) : null}
        </Section>

        {cal ? (
          <Section title="Workout Days">
            <View style={styles.calendar}>
              <MonthGrid cal={cal} weekStart={data.ctx.weekStart} selected={day} onSelect={pickDay} />
            </View>
          </Section>
        ) : (
          <Section title="Workouts per Month">
            {r.busiest_month ? (
              <View style={styles.months}>
                <BarChart
                  label="Workouts per month"
                  bars={r.months.map((m) => ({
                    key: m.start,
                    label: periodLabel('month', m.start).slice(0, 3),
                    value: m.workouts,
                    text: count(m.workouts, 'workout'),
                  }))}
                />
                <AppText variant="subheadline" color="secondaryLabel">
                  {`Busiest: ${periodLabel('month', r.busiest_month)}`}
                </AppText>
              </View>
            ) : (
              <ListRow title={`No workouts in ${label}.`} />
            )}
          </Section>
        )}
        {day ? (
          <Section title={dayLabel(day, today)}>
            {on(day).length === 0 ? <ListRow title="No workout this day." /> : null}
            {on(day).map((w) => {
              const t = workoutTotals(w, data.ctx);
              return (
                <ListRow
                  key={w.id}
                  title={w.title}
                  subtitle={`${w.ended_at ? durationText(t.duration_s) : 'In progress'} · ${volumeText(t.volume_kg, unit)}`}
                  onPress={() => openWorkout(w.id)}
                />
              );
            })}
          </Section>
        ) : null}

        <Section title="Personal Records">
          {r.prs.length === 0 ? <ListRow title={`No records this ${period}.`} /> : null}
          {r.prs.map((p) => (
            <ListRow
              key={`${p.workout_id}-${p.exercise_id}-${p.kind}`}
              title={p.title}
              subtitle={`${RECORD_LABEL[p.kind]} ${recordValueText(p.kind, p.value, data.ctx.info(p.exercise_id).type, unit, distance)} · ${shortDate(p.local_date, today)}`}
              onPress={() => openWorkout(p.workout_id)}
            />
          ))}
        </Section>

        <Section
          title="Muscles"
          footer={compare ? `Share of sets. The thin bar is ${before}.` : 'Share of sets.'}
        >
          {shares.length === 0 ? (
            <ListRow title={`No working sets this ${period}.`} />
          ) : (
            <ShareBars rows={shares} compare={compare} />
          )}
        </Section>

        <Section title="Top Exercises">
          {r.top_exercises.length === 0 ? <ListRow title={`No exercises this ${period}.`} /> : null}
          {r.top_exercises.map((m) => (
            <ListRow
              key={m.exercise_id}
              title={m.title}
              subtitle={`${count(m.sessions, 'session')} · ${count(m.sets, 'set')} · ${volumeText(m.volume_kg, unit)}`}
              onPress={() => router.push({ pathname: '/exercises/[id]', params: { id: m.exercise_id } })}
            />
          ))}
        </Section>
      </Page>
    </>
  );
}

/** Steps to the month or year beside this one; with none there it's disabled. */
function Arrow({ label, back, onPress }: { label: string; back: boolean; onPress: (() => void) | null }) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: onPress === null }}
      disabled={onPress === null}
      onPress={onPress ?? undefined}
      style={({ pressed }) => [
        styles.arrow,
        back ? styles.back : null,
        { opacity: onPress === null ? 0.3 : pressed ? 0.5 : 1 },
      ]}
    >
      <Icon name="chevron" size={18} color={colors.tint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center' },
  label: { flex: 1, textAlign: 'center' },
  // The largest text needs the whole width for a month's name.
  stacked: { flexWrap: 'wrap', justifyContent: 'space-between' },
  above: { width: '100%', textAlign: 'center' },
  arrow: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  back: { transform: [{ rotate: '180deg' }] },
  calendar: { padding: 8 },
  months: { padding: 16, gap: 12 },
});
