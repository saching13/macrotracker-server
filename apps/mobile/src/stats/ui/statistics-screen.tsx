import { space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Card, SectionHeader } from '../../ui';
import { weightLabel } from '../../workout/fields';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { distribution, muscleSets, topExercises } from '../compute';
import { useStatsData } from '../use-stats';
import {
  RANGES,
  RANGE_LABEL,
  type RangeKey,
  bucketOf,
  distributionRows,
  distributionShades,
  percentText,
  rangeOf,
  setCountRows,
} from '../view';
import { HBar, Segmented } from './charts';
import { BodyGraph, Divider, LinkRow } from './parts';

/**
 * The advanced statistics for a range: effective sets per muscle group, the
 * muscle distribution against the period before (as bars and on the body),
 * and the main exercises.
 */
export function StatisticsScreen() {
  const { snap } = useLiveWorkout();
  const data = useStatsData(snap);
  const router = useRouter();
  const { colors } = useTheme();
  const [key, setKey] = useState<RangeKey>('30d');
  const today = localDateOf(Date.now());
  const unit = snap?.prefs.unit ?? 'kg';

  const derived = useMemo(() => {
    if (!data) return null;
    const first = data.workouts.reduce<string | null>(
      (lo, w) => (lo === null || w.local_date < lo ? w.local_date : lo),
      null,
    );
    const range = rangeOf(key, today, first);
    const dist = distribution(data, range);
    const sets = setCountRows(muscleSets(data, bucketOf(key), range));
    return {
      sets,
      maxSets: Math.max(0, ...sets.map((s) => s.value)),
      rows: distributionRows(dist.current, dist.previous),
      shades: distributionShades(dist.current),
      main: topExercises(data, range, 10),
    };
  }, [data, key, today]);

  if (!snap?.loaded || !derived) return <Loading title="Statistics" />;
  const maxShare = Math.max(0, ...derived.rows.flatMap((r) => [r.current, r.previous]));

  return (
    <StackPage title="Statistics">
      <Segmented name="Range" options={RANGES} labels={RANGE_LABEL} value={key} onChange={setKey} />

      <SectionHeader>Sets per muscle group</SectionHeader>
      <Card>
        <View style={styles.pad}>
          {derived.sets.length === 0 ? (
            <Body secondary>No working sets in this range.</Body>
          ) : (
            derived.sets.map((s) => (
              <HBar
                key={s.muscle}
                label={s.label}
                fraction={derived.maxSets > 0 ? s.value / derived.maxSets : 0}
                text={s.text}
              />
            ))
          )}
          <Text style={[typography.caption, { color: colors.secondaryLabel }]}>
            A set counts 1 for its main muscle and ½ for each secondary one. Warm-ups don’t count.
          </Text>
        </View>
      </Card>

      <SectionHeader>Muscle distribution</SectionHeader>
      <Card>
        <View style={styles.pad}>
          <BodyGraph shades={derived.shades} empty="No working sets in this range." />
          {derived.rows.map((r) => (
            <HBar
              key={r.muscle}
              label={r.label}
              fraction={maxShare > 0 ? r.current / maxShare : 0}
              previous={maxShare > 0 ? r.previous / maxShare : 0}
              text={`${percentText(r.current)} (was ${percentText(r.previous)})`}
            />
          ))}
          <Text style={[typography.caption, { color: colors.secondaryLabel }]}>
            Share of sets; the thin bar is the same number of days before.
          </Text>
        </View>
      </Card>

      <SectionHeader>Main exercises</SectionHeader>
      <Card>
        {derived.main.length === 0 ? (
          <View style={styles.pad}>
            <Body secondary>No exercises in this range.</Body>
          </View>
        ) : (
          derived.main.map((m, i) => (
            <View key={m.exercise_id}>
              {i > 0 ? <Divider /> : null}
              <LinkRow
                title={m.title}
                detail={`${m.sessions === 1 ? '1 session' : `${m.sessions} sessions`} · ${m.sets} sets${
                  m.best_e1rm_kg !== null ? ` · best 1RM ${weightLabel(m.best_e1rm_kg, unit)}` : ''
                }`}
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
  pad: { padding: space.l, gap: space.xs },
});
