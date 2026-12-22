import {
  AppButton,
  AppText,
  ErrorText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
} from '@macrotracker/native-ui';
import type { DistanceUnit, ExerciseType, WeightUnit } from '@macrotracker/shared';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LocalWrite } from '../../sync/types';
import {
  FIELDS,
  SET_TYPE_NAME,
  clock,
  distanceUnit,
  metersToField,
  trimNumber,
  weightLabel,
} from '../../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { RoutineExerciseRow, RoutineSetRow } from '../../workout/types';
import * as ed from '../editor';
import { RULE_NAME } from './routine-exercise';
import { useRoutineMenu } from './routine-menu';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A routine to read and start; its bar edits it, moves it and deletes it. */
export function RoutineScreen({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  // Kept while this screen's own Delete runs, until the screen has gone.
  const [held, setHeld] = useState<ed.RoutineDraft | null>(null);
  const draft = (snap?.loaded ? ed.loadRoutine(snap, id) : null) ?? held;
  return (
    <>
      <Stack.Screen options={{ title: 'Routine' }} />
      {!live || !snap?.loaded ? (
        <Loading />
      ) : draft ? (
        <Routine live={live} snap={snap} draft={draft} hold={setHeld} />
      ) : (
        <Page>
          <ErrorText>This routine isn’t on this phone. It was deleted, or hasn’t synced yet.</ErrorText>
        </Page>
      )}
    </>
  );
}

function Routine({
  live,
  snap,
  draft,
  hold,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  draft: ed.RoutineDraft;
  /** What to show if the routine goes while this screen writes. */
  hold: (draft: ed.RoutineDraft | null) => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const { routine } = draft;
  const save = async (writes: LocalWrite[]) => {
    setError(null);
    hold(draft);
    try {
      await live.save(writes);
      if (ed.loadRoutine(live.getSnapshot(), routine.id)) hold(null);
      return true;
    } catch (e) {
      hold(null);
      setError(message(e));
      return false;
    }
  };
  const menu = useRoutineMenu({ live, save, onDeleted: () => router.back() })(routine.id);
  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      await live.startRoutine(routine.id);
      const now = live.getSnapshot();
      if (now.session) router.navigate('/workout');
      else setError(now.error ?? 'Couldn’t start the workout.');
    } catch (e) {
      setError(message(e));
    }
    setStarting(false);
  };

  const titleOf = (exerciseId: string) => snap.exercises.get(exerciseId)?.title ?? 'Exercise';
  const folder = snap.folders.find((f) => f.id === routine.folder_id);
  const exercises = ed.exercisesIn(draft);
  const supersets = ed.supersetNames(exercises);
  const busy = snap.session !== null;
  return (
    <>
      <HeaderActions
        actions={[
          { label: 'Edit', onPress: menu.find((i) => i.key === 'edit')?.onPress },
          { icon: 'more', label: 'More', menu: menu.filter((i) => i.key !== 'edit') },
        ]}
      />
      <Page>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Section footer={busy ? 'Finish or discard the workout in progress to start this one.' : undefined}>
          <View style={styles.card}>
            {folder ? (
              <AppText variant="subheadline" color="secondaryLabel">
                {folder.title}
              </AppText>
            ) : null}
            <AppText variant="title2" accessibilityRole="header">
              {routine.title}
            </AppText>
            {routine.notes ? <AppText style={styles.notes}>{routine.notes}</AppText> : null}
            <View style={styles.button}>
              <AppButton title="Start Workout" disabled={busy || starting} onPress={() => void start()} />
            </View>
          </View>
        </Section>
        <Section title="Exercises">
          {exercises.length === 0 ? <ListRow title="No exercises yet" /> : null}
          {exercises.map((e) => (
            <ExerciseRow
              key={e.id}
              exercise={e}
              title={titleOf(e.exercise_id)}
              lines={setLines(
                ed.setsIn(draft, e.id),
                snap.exercises.get(e.exercise_id)?.type ?? 'weight_reps',
                snap.prefs.unit,
                snap.prefs.distance,
              )}
              restS={e.rest_seconds ?? snap.prefs.defaultRestSeconds}
              superset={e.superset_group !== null ? (supersets.get(e.superset_group) ?? null) : null}
              backups={e.alternates.map(titleOf)}
            />
          ))}
        </Section>
      </Page>
    </>
  );
}

function ExerciseRow({
  exercise,
  title,
  lines,
  restS,
  superset,
  backups,
}: {
  exercise: RoutineExerciseRow;
  title: string;
  lines: readonly string[];
  restS: number;
  superset: string | null;
  backups: readonly string[];
}) {
  const rest = restS > 0 ? `Rest ${clock(restS)}` : null;
  // With one kind of set, the rest fits on its line.
  const plan = !rest ? lines : lines.length === 1 ? [`${lines[0]} · ${rest}`] : [...lines, rest];
  const prog = exercise.progression;
  const more = [
    exercise.notes,
    backups.length ? `${backups.length === 1 ? 'Backup' : 'Backups'}: ${backups.join(', ')}` : null,
    prog
      ? [
          `${RULE_NAME[prog.rule]} progression`,
          `+${trimNumber(prog.increment)} ${prog.increment_unit}`,
          `Deload ${trimNumber(prog.deload_percent)}% after ${prog.stall_limit} ${prog.stall_limit === 1 ? 'miss' : 'misses'}`,
        ].join(' · ')
      : null,
  ].filter((x) => x !== null);
  return (
    // One element to a screen reader, which reads the texts in order.
    <View accessible style={styles.row}>
      {superset ? (
        <AppText variant="footnote" color="tintText">
          {superset}
        </AppText>
      ) : null}
      <AppText variant="headline">{title}</AppText>
      {plan.map((line, i) => (
        <AppText key={i} variant="subheadline" color="secondaryLabel" style={styles.figures}>
          {line}
        </AppText>
      ))}
      {more.map((line, i) => (
        <AppText key={i} variant="footnote" color="secondaryLabel">
          {line}
        </AppText>
      ))}
    </View>
  );
}

/** "5–8", "5", "8+", "up to 8"; null without a target. */
function repRange({ reps_min: min, reps_max: max }: RoutineSetRow): string | null {
  if (min === null) return max === null ? null : `up to ${max}`;
  if (max === null) return `${min}+`;
  return min === max ? String(min) : `${min}–${max}`;
}

/** The planned sets, those alike next to each other as one line: "3 × 5–8 · 60 kg". */
export function setLines(
  sets: readonly RoutineSetRow[],
  type: ExerciseType,
  unit: WeightUnit,
  distance: DistanceUnit,
): string[] {
  const fields = FIELDS[type];
  const groups: { count: number; lead: string | null; rest: string }[] = [];
  for (const s of sets) {
    const values = [
      fields.includes('reps') ? repRange(s) : null,
      fields.includes('distance') && s.distance_m !== null
        ? `${metersToField(s.distance_m, type, distance)} ${distanceUnit(type, distance)}`
        : null,
      fields.includes('duration') && s.duration_s !== null ? clock(s.duration_s) : null,
    ].filter((v) => v !== null);
    const sign = type === 'bodyweight_reps' ? '+' : type === 'bodyweight_assisted_reps' ? '−' : '';
    const [lead = null, ...others] = values;
    const rest = [
      ...others,
      fields.includes('weight') && s.weight_kg !== null && s.weight_kg > 0
        ? `${sign}${weightLabel(s.weight_kg, unit)}`
        : null,
      s.rpe_target !== null ? `RPE ${trimNumber(s.rpe_target, 1)}` : null,
      s.rir_target !== null ? `RIR ${s.rir_target}` : null,
      s.type === 'normal' ? null : SET_TYPE_NAME[s.type],
    ]
      .filter((v) => v !== null)
      .map((v) => ` · ${v}`)
      .join('');
    const last = groups.at(-1);
    if (last && last.lead === lead && last.rest === rest) last.count++;
    else groups.push({ count: 1, lead, rest });
  }
  if (groups.length === 0) return ['No sets'];
  return groups.map(
    (g) => (g.lead ? `${g.count} × ${g.lead}` : `${g.count} ${g.count === 1 ? 'set' : 'sets'}`) + g.rest,
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 2 },
  notes: { marginTop: 8 },
  button: { marginTop: 12 },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  figures: { fontVariant: ['tabular-nums'] },
});
