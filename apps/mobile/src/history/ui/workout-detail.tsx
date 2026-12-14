import { space, typography } from '@macrotracker/design-tokens';
import type { ExerciseType } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { routineFromWorkout, saveRoutineWrites, supersetNames } from '../../routines/editor';
import { nextRoutinePosition } from '../../routines/list';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Button } from '../../ui';
import { useLiveWorkout } from '../../workout/provider';
import { exercisesOf, setsOf } from '../../workout/session';
import { ActionSheet } from '../../workout/ui/sheet';
import { PrList, Stats } from '../../workout/ui/summary';
import { deleteWrites, deviceClock, pastPrs, pastTotals, sessionOf } from '../edit';
import { dayLabel } from '../feed';
import { PastExercise } from './past-exercise';
import { useHistory } from './use-history';

/** A finished workout: its exercises and sets with PR badges; edit, save as a routine, or delete. */
export function WorkoutDetail({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const { colors } = useTheme();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const past = snap?.past;
  const history = snap?.history;
  const session = useMemo(() => (past ? sessionOf(past, id) : null), [past, id]);
  const prs = useMemo(
    () => (session && data && history ? pastPrs(session, history, data.ctx) : null),
    [session, data, history],
  );

  if (!live || !snap?.loaded || !data) return <Loading title="Workout" />;
  if (!session || !prs) {
    return (
      <StackPage title="Workout">
        <Body secondary>
          This workout isn’t on this phone any more. It may have been deleted on another device.
        </Body>
      </StackPage>
    );
  }
  const w = session.workout;
  const totals = pastTotals(session, data.ctx);
  const unit = snap.prefs.unit;
  // Archived exercises too: a past workout still shows them as they were logged.
  const typeOf = (exerciseId: string): ExerciseType => snap.exercises.get(exerciseId)?.type ?? 'weight_reps';
  const titleOf = (exerciseId: string) =>
    snap.exercises.get(exerciseId)?.title ??
    session.exercises.find((e) => e.exercise_id === exerciseId)?.exercise_title ??
    'Exercise';
  const exercises = exercisesOf(session);
  const groups = supersetNames(exercises);
  const start = Date.parse(w.started_at);
  const timeRange = `${deviceClock.timeOf(start)}${w.ended_at ? ` – ${deviceClock.timeOf(Date.parse(w.ended_at))}` : ''}`;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveAsRoutine = () =>
    run(async () => {
      const routineId = randomUUID();
      const draft = routineFromWorkout(
        session,
        { id: routineId, position: nextRoutinePosition(snap.folders, snap.routines, null) },
        randomUUID,
      );
      await live.save(saveRoutineWrites(null, draft));
      router.push({ pathname: '/routines/[id]', params: { id: routineId } });
    });

  return (
    <StackPage title="Workout">
      <Text accessibilityRole="header" style={[typography.title, { color: colors.label }]}>
        {w.title}
      </Text>
      <Text style={[typography.footnote, { color: colors.secondaryLabel, marginBottom: space.m }]}>
        {dayLabel(w.local_date, data.today)} · {timeRange}
      </Text>
      <Stats durationS={totals.duration_s} volumeKg={totals.volume_kg} sets={totals.sets} unit={unit} />
      <PrList prs={prs.list.map((p) => ({ ...p, title: titleOf(p.exercise_id) }))} />
      {w.notes ? (
        <Text style={[typography.body, { color: colors.label, marginTop: space.m }]}>{w.notes}</Text>
      ) : null}

      <View style={{ marginTop: space.l }}>
        {exercises.map((e) => (
          <PastExercise
            key={e.id}
            exercise={e}
            sets={setsOf(session, e.id)}
            type={typeOf(e.exercise_id)}
            unit={unit}
            distanceUnit={snap.prefs.distance}
            superset={e.superset_group !== null ? (groups.get(e.superset_group) ?? null) : null}
            substitutedFor={e.substituted_for ? titleOf(e.substituted_for) : null}
            prsBySet={prs.bySet}
            sessionPrs={prs.byExercise.get(e.id) ?? []}
          />
        ))}
      </View>

      {error ? (
        <Text style={[typography.footnote, { color: colors.danger, marginBottom: space.m }]}>{error}</Text>
      ) : null}
      <View style={{ gap: space.m }}>
        <Button
          title="Edit workout"
          disabled={busy}
          onPress={() => router.push({ pathname: '/workouts/[id]/edit', params: { id } })}
        />
        <Button title="Save as routine" tone="tonal" disabled={busy} onPress={() => void saveAsRoutine()} />
        <Button title="Delete workout" tone="danger" disabled={busy} onPress={() => setConfirmDelete(true)} />
      </View>
      <ActionSheet
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this workout?"
        actions={[
          {
            label: 'Delete workout',
            tone: 'danger',
            onPress: () =>
              void run(async () => {
                await live.save(deleteWrites(session));
                if (router.canGoBack()) router.back();
              }),
          },
        ]}
      />
    </StackPage>
  );
}
