import { radius, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { dayLabel, shortDate } from '../../history/feed';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Button, Card, SectionHeader } from '../../ui';
import { RECORD_LABEL } from '../../workout/derive';
import { SET_TYPE_LABEL, setSummary } from '../../workout/fields';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { chart, exerciseHistory, records, strength } from '../compute';
import { useStatsData } from '../use-stats';
import { CHART_OF, enumLabel, recordCards, setRecordRows, strengthView } from '../view';
import { LineChart } from './charts';
import { Divider } from './parts';

const HISTORY_PAGE = 20;

/**
 * One exercise: its records (each with a chart of every session and a link
 * to the workout that set it), the heaviest weight for each rep count, the
 * strength level for the squat, bench and deadlift, and every session.
 */
export function ExerciseScreen({ id }: { id: string }) {
  const { snap } = useLiveWorkout();
  const data = useStatsData(snap);
  const router = useRouter();
  const { colors } = useTheme();
  const [shown, setShown] = useState(HISTORY_PAGE);
  const today = localDateOf(Date.now());
  const unit = snap?.prefs.unit ?? 'kg';
  const distance = snap?.prefs.distance ?? 'km';

  const derived = useMemo(() => {
    if (!data) return null;
    const type = data.ctx.info(id).type;
    const recs = records(data, id);
    const cards = recordCards(recs, type, unit, distance).map((c) => ({
      ...c,
      points: chart(data, id, CHART_OF[c.kind]).map((p) => ({ key: p.workout_id, value: p.value })),
    }));
    return {
      type,
      sessions: recs.sessions,
      cards,
      setRecords: setRecordRows(recs, unit),
      strength: strengthView(strength(data, id), unit),
      history: exerciseHistory(data, id),
    };
  }, [data, id, unit, distance]);

  if (!snap?.loaded || !data || !derived) return <Loading title="Exercise" />;
  const ex = data.exercises.get(id);
  const title =
    ex?.title ||
    data.workouts.flatMap((w) => w.exercises).find((e) => e.exercise_id === id)?.title ||
    'Exercise';
  const openWorkout = (workoutId: string) =>
    workoutId === snap.session?.workout.id
      ? router.push('/workout')
      : router.push({ pathname: '/workouts/[id]', params: { id: workoutId } });

  return (
    <StackPage title={title}>
      <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
        {ex ? `${enumLabel(ex.primary_muscle)} · ${enumLabel(ex.equipment)} · ` : ''}
        {derived.sessions === 1 ? '1 session' : `${derived.sessions} sessions`}
        {ex?.own?.archived ? ' · Archived' : ''}
      </Text>

      <SectionHeader>Records</SectionHeader>
      {derived.cards.length === 0 ? (
        <Card>
          <View style={styles.pad}>
            <Body secondary>No records yet. Finish a set of this exercise and its bests show here.</Body>
          </View>
        </Card>
      ) : (
        <View style={{ gap: space.s }}>
          {derived.cards.map((c) => (
            <Pressable
              key={c.kind}
              accessibilityRole="button"
              accessibilityLabel={`${c.label}: ${c.value}${c.detail ? ` (${c.detail})` : ''}, ${dayLabel(c.date, today)}`}
              onPress={() => openWorkout(c.workoutId)}
              style={({ pressed }) => [
                styles.record,
                { backgroundColor: colors.secondaryGroupedBackground, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <View style={styles.recordHead}>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>{c.label}</Text>
                  <Text style={[typography.title, { color: colors.label, fontVariant: ['tabular-nums'] }]}>
                    {c.value}
                    {c.detail ? (
                      <Text style={[typography.footnote, { color: colors.secondaryLabel }]}> {c.detail}</Text>
                    ) : null}
                  </Text>
                </View>
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                  {shortDate(c.date, today)}
                </Text>
              </View>
              {c.points.length > 1 ? <LineChart points={c.points} /> : null}
            </Pressable>
          ))}
        </View>
      )}

      {derived.setRecords.length > 0 ? (
        <>
          <SectionHeader>Set records</SectionHeader>
          <Card>
            {derived.setRecords.map((r, i) => (
              <View key={r.reps}>
                {i > 0 ? <Divider /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${r.reps} ${r.reps === 1 ? 'rep' : 'reps'}: ${r.weight}, ${dayLabel(r.date, today)}`}
                  onPress={() => openWorkout(r.workoutId)}
                  style={styles.setRecord}
                >
                  <Text style={[typography.body, { color: colors.label, width: 72 }]}>
                    {r.reps} {r.reps === 1 ? 'rep' : 'reps'}
                  </Text>
                  <Text
                    style={[typography.body, { color: colors.label, flex: 1, fontVariant: ['tabular-nums'] }]}
                  >
                    {r.weight}
                  </Text>
                  <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                    {shortDate(r.date, today)}
                  </Text>
                </Pressable>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {derived.strength ? (
        <>
          <SectionHeader>Strength level</SectionHeader>
          <Card>
            <View style={styles.pad}>
              {derived.strength.state === 'unavailable' ? (
                <Body secondary>{derived.strength.reason}</Body>
              ) : (
                <>
                  <Text style={[typography.title, { color: colors.label }]}>{derived.strength.level}</Text>
                  <Body secondary>
                    Best 1RM {derived.strength.best} · {derived.strength.ratio}
                  </Body>
                  {derived.strength.next ? <Body secondary>Next: {derived.strength.next}</Body> : null}
                  {derived.strength.thresholds.map((t) => (
                    <View key={t.level} style={styles.threshold}>
                      <Text
                        style={[
                          typography.body,
                          { color: t.reached ? colors.label : colors.secondaryLabel, flex: 1 },
                        ]}
                      >
                        {t.level}
                      </Text>
                      <Text
                        style={[typography.body, { color: t.reached ? colors.label : colors.secondaryLabel }]}
                      >
                        {t.weight}
                      </Text>
                    </View>
                  ))}
                  <Text style={[typography.caption, { color: colors.secondaryLabel }]}>
                    Against a standard of body-weight multiples, not other users.
                  </Text>
                </>
              )}
            </View>
          </Card>
        </>
      ) : null}

      <SectionHeader>History</SectionHeader>
      {derived.history.length === 0 ? (
        <Card>
          <View style={styles.pad}>
            <Body secondary>Not done yet.</Body>
          </View>
        </Card>
      ) : (
        <View style={{ gap: space.s }}>
          {derived.history.slice(0, shown).map((s) => (
            <Pressable
              key={s.workout_id}
              accessibilityRole="button"
              accessibilityLabel={`${s.title}, ${dayLabel(s.local_date, today)}`}
              onPress={() => openWorkout(s.workout_id)}
              style={({ pressed }) => [
                styles.session,
                { backgroundColor: colors.secondaryGroupedBackground, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <View style={styles.recordHead}>
                <Text style={[typography.headline, { color: colors.label, flex: 1 }]} numberOfLines={1}>
                  {s.title}
                </Text>
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                  {dayLabel(s.local_date, today)}
                </Text>
              </View>
              {s.sets.map((x, i) => {
                const what = setSummary(x, derived.type, unit, distance) ?? '–';
                const tag =
                  SET_TYPE_LABEL[x.type] ||
                  String(s.sets.slice(0, i + 1).filter((y) => y.type !== 'warmup').length);
                return (
                  <Text
                    key={x.id}
                    style={[
                      typography.body,
                      { color: x.type === 'warmup' ? colors.secondaryLabel : colors.label },
                    ]}
                  >
                    {tag} {what}
                  </Text>
                );
              })}
              {s.prs.length > 0 ? (
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                  {s.prs.map((k) => RECORD_LABEL[k]).join(' · ')}
                </Text>
              ) : null}
            </Pressable>
          ))}
          {derived.history.length > shown ? (
            <Button tone="tonal" title="Show more" onPress={() => setShown((n) => n + HISTORY_PAGE)} />
          ) : null}
        </View>
      )}
    </StackPage>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.l, gap: space.s },
  record: { borderRadius: radius.card, padding: space.l, gap: space.s },
  recordHead: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  setRecord: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
  threshold: { flexDirection: 'row', alignItems: 'center' },
  session: { borderRadius: radius.card, padding: space.l, gap: space.xs },
});
