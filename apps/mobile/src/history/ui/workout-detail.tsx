import { AppText, ErrorText, HeaderActions, ListRow, Loading, Page, Section } from '@macrotracker/native-ui';
import type { ExerciseType } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { routineFromWorkout, saveRoutineWrites, supersetNames } from '../../routines/editor';
import { nextRoutinePosition } from '../../routines/list';
import { RECORD_LABEL } from '../../workout/derive';
import { clock } from '../../workout/fields';
import { useLiveWorkout } from '../../workout/provider';
import { exercisesOf, setsOf } from '../../workout/session';
import type { Session } from '../../workout/types';
import { volumeLabel } from '../../workout/ui/summary';
import { useDeleteWorkout } from '../delete';
import { deviceClock, pastPrs, pastTotals, sessionOf } from '../edit';
import { dayLabel } from '../feed';
import { PastExercise } from './past-exercise';
import { useHistory } from './use-history';

/** A finished workout: its totals, records, exercises and sets; edit, save as a routine, or delete. */
export function WorkoutDetail({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const { remove, error: deleteError } = useDeleteWorkout();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Still shown while it's being deleted, and as the screen slides away.
  const [deleting, setDeleting] = useState<Session | null>(null);
  const past = snap?.past;
  const history = snap?.history;
  const stored = useMemo(() => (past ? sessionOf(past, id) : null), [past, id]);
  const session = deleting ?? stored;
  const prs = useMemo(
    () => (session && data && history ? pastPrs(session, history, data.ctx) : null),
    [session, data, history],
  );

  const title = <Stack.Screen options={{ title: 'Workout' }} />;
  if (!live || !snap?.loaded || !data) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }
  if (!session || !prs) {
    return (
      <>
        {title}
        <Page>
          <Section>
            <ListRow title="This workout isn’t on this phone any more. It may have been deleted on another device." />
          </Section>
        </Page>
      </>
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

  const saveAsRoutine = async () => {
    setBusy(true);
    setError(null);
    try {
      const routineId = randomUUID();
      const { folders, routines } = live.getSnapshot();
      const draft = routineFromWorkout(
        session,
        { id: routineId, position: nextRoutinePosition(folders, routines, null) },
        randomUUID,
      );
      await live.save(saveRoutineWrites(null, draft));
      router.push({ pathname: '/routines/[id]', params: { id: routineId } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const deleteWorkout = async () => {
    setError(null);
    setDeleting(session);
    if ((await remove(id)) && router.canGoBack()) router.back();
    else setDeleting(null);
  };

  const off = busy || deleting !== null;
  const problem = error ?? deleteError;
  return (
    <>
      {title}
      <HeaderActions
        actions={[
          {
            label: 'Edit',
            disabled: off,
            onPress: () => router.push({ pathname: '/workouts/[id]/edit', params: { id } }),
          },
          {
            icon: 'more',
            label: 'Workout options',
            menu: [
              {
                key: 'routine',
                title: 'Save as Routine',
                icon: 'copy',
                disabled: off,
                onPress: () => void saveAsRoutine(),
              },
              {
                key: 'delete',
                title: 'Delete Workout',
                icon: 'trash',
                destructive: true,
                disabled: off,
                onPress: () => void deleteWorkout(),
              },
            ],
          },
        ]}
      />
      <Page>
        {problem ? <ErrorText>{problem}</ErrorText> : null}
        <Section>
          <View style={styles.name}>
            <AppText variant="title2" accessibilityRole="header">
              {w.title}
            </AppText>
            <AppText variant="subheadline" color="secondaryLabel">
              {`${dayLabel(w.local_date, data.today)} · ${timeRange}`}
            </AppText>
          </View>
          <ListRow title="Duration" value={clock(totals.duration_s)} />
          <ListRow title="Volume" value={volumeLabel(totals.volume_kg, unit)} />
          <ListRow title="Sets" value={String(totals.sets)} />
        </Section>
        {prs.list.length ? (
          <Section title="Records">
            {prs.list.map((p) => (
              <ListRow
                key={`${p.exercise_id}-${p.kind}`}
                title={titleOf(p.exercise_id)}
                subtitle={RECORD_LABEL[p.kind]}
              />
            ))}
          </Section>
        ) : null}
        {w.notes ? (
          <Section title="Notes">
            <ListRow title={w.notes} />
          </Section>
        ) : null}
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
      </Page>
    </>
  );
}

const styles = StyleSheet.create({
  name: { padding: 16, gap: 2 },
});
