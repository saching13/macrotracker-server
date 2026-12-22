import { apple } from '@macrotracker/design-tokens';
import {
  AppButton,
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  useAppTheme,
  useKeyboardRoom,
  usePageBottomInset,
  closeOpenSwipe,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { supersetNames } from '../../routines/editor';
import { gymSpec } from '../../settings/gyms';
import { previousBySet, priorBests } from '../../workout/derive';
import { clock } from '../../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import * as ops from '../../workout/session';
import { type Session, pickable } from '../../workout/types';
import { ExerciseCard } from '../../workout/ui/exercise-card';
import { ExercisePicker } from '../../workout/ui/exercise-picker';
import { ScreenEdits, useEditorFields } from '../../workout/ui/number-cell';
import { exerciseItems, setItems } from '../../workout/ui/workout-menus';
import { volumeLabel } from '../../workout/ui/summary';
import {
  MAX_EXERCISES,
  canAddExercise,
  canAddSet,
  checkDraft,
  deviceClock,
  isEdited,
  pastPrs,
  pastTotals,
  retime,
  saveWrites,
  sessionOf,
  timesOf,
  type WorkoutTimes,
} from '../edit';
import { useHistory } from './use-history';

/** Editing a finished workout: values, sets, exercises, name, notes, date and times. */
export function WorkoutEdit({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const ready = live && snap?.loaded;
  const original = ready ? sessionOf(snap.past, id) : null;
  if (ready && original) return <Editor key={id} live={live} snap={snap} original={original} />;
  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
      <HeaderActions actions={[{ label: 'Save', prominent: true, disabled: true }]} />
      {ready ? (
        <Page>
          <Section>
            <ListRow title="This workout isn’t on this phone any more. It may have been deleted on another device." />
          </Section>
        </Page>
      ) : (
        <Loading />
      )}
    </>
  );
}

function Editor({ live, snap, original }: { live: LiveWorkout; snap: LiveSnapshot; original: Session }) {
  const { colors, scheme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const pageInset = usePageBottomInset();
  const keyboardRoom = useKeyboardRoom();
  const data = useHistory(snap);
  // The workout as it was when editing began: Save writes the difference from it.
  const [base] = useState(original);
  const [draft, setDraft] = useState<Session>(original);
  // The draft as of the last change, ahead of the render: Save reads it after
  // committing what's still being typed (`edits`).
  const latest = useRef(draft);
  const change = (fn: (d: Session) => Session) => {
    latest.current = fn(latest.current);
    setDraft(latest.current);
  };
  const { edits, typing, watch, flush } = useEditorFields();
  const [times, setTimes] = useState<WorkoutTimes>(() => timesOf(original.workout, deviceClock));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState(false);

  const baseTimes = useMemo(() => timesOf(base.workout, deviceClock), [base]);
  const dirty =
    typing ||
    isEdited(base, draft) ||
    times.date !== baseTimes.date ||
    times.start !== baseTimes.start ||
    times.end !== baseTimes.end;
  const leave = useUnsavedChanges(dirty);
  // Cancel commits what's still being typed, then closes from an effect: by
  // then the guard above knows about it.
  const [canceling, setCanceling] = useState(false);
  const cancel = () => {
    flush();
    setCanceling(true);
  };
  useEffect(() => {
    if (!canceling) return;
    setCanceling(false);
    router.back();
  }, [canceling, router]);

  const ctx = data?.ctx;
  // The records before this workout depend on its start, which the draft keeps until saved.
  const prior = useMemo(() => (ctx ? priorBests(base, snap.history, ctx) : null), [base, snap.history, ctx]);
  const prs = useMemo(
    () => (ctx && prior ? pastPrs(draft, snap.history, ctx, prior) : null),
    [draft, snap.history, ctx, prior],
  );
  const previous = useMemo(() => previousBySet(draft, snap.history), [draft, snap.history]);
  const opCtx = { uuid: randomUUID, now: Date.now };
  /** Applies an operation to the latest draft. */
  const apply = (op: (d: Session) => ops.Writes) =>
    change((d) => {
      const writes = op(d);
      return writes.length ? ops.applyWrites(d, writes) : d;
    });
  const unit = snap.prefs.unit;
  const exercises = ops.exercisesOf(draft);
  const names = supersetNames(exercises);
  // Plate lines for the gym the workout was done at, if it's still there.
  const workoutGym = useMemo(() => {
    const g = snap.gyms.find((x) => x.id === draft.workout.gym_id);
    return g ? gymSpec(g) : null;
  }, [snap.gyms, draft.workout.gym_id]);
  const retimed = retime(draft.workout, times, deviceClock);
  const totals = ctx
    ? pastTotals('workout' in retimed ? { ...draft, workout: retimed.workout } : draft, ctx)
    : null;

  const fail = (why: string) => {
    // The message is at the bottom of the screen, where the keyboard is.
    Keyboard.dismiss();
    setError(why);
  };
  const save = async () => {
    setError(null);
    // Values still being typed (the keyboard is open) are part of the save.
    flush();
    const current = latest.current;
    const moved = retime(current.workout, times, deviceClock);
    if ('error' in moved) return fail(moved.error);
    const next = { ...current, workout: moved.workout };
    const problem = checkDraft(next);
    if (problem) return fail(problem);
    setSaving(true);
    try {
      await live.save(saveWrites(base, next));
      leave(() => router.back());
    } catch (e) {
      setSaving(false);
      fail(e instanceof Error ? e.message : String(e));
    }
  };

  const timeField = (key: keyof WorkoutTimes, title: string, placeholder: string) => (
    <FieldRow
      title={title}
      value={times[key]}
      placeholder={placeholder}
      keyboardAppearance={scheme}
      keyboardType="numbers-and-punctuation"
      autoCorrect={false}
      onChangeText={(t) => setTimes((x) => ({ ...x, [key]: t }))}
    />
  );

  return (
    <ScreenEdits.Provider value={edits}>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: saving, onPress: cancel }]} />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: saving, onPress: () => void save() }]}
      />
      <View style={[styles.screen, { backgroundColor: colors.groupedBackground }]}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={keyboardRoom}
          onScrollBeginDrag={closeOpenSwipe}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: pageInset + (error ? 96 : 32) }}
        >
          <View {...watch} testID="workout-form" style={styles.content}>
            <Section>
              <FieldRow
                title="Name"
                testID="edit-workout-title"
                value={draft.workout.title}
                maxLength={200}
                keyboardAppearance={scheme}
                onChangeText={(title) => change((d) => ({ ...d, workout: { ...d.workout, title } }))}
              />
              {timeField('date', 'Date', 'YYYY-MM-DD')}
              {timeField('start', 'Start', 'HH:MM')}
              {timeField('end', 'End', 'HH:MM')}
            </Section>
            <Section>
              <TextInput
                accessibilityLabel="Notes"
                value={draft.workout.notes ?? ''}
                placeholder="Notes"
                maxLength={4000}
                multiline
                placeholderTextColor={colors.tertiaryLabel}
                keyboardAppearance={scheme}
                onChangeText={(notes) =>
                  change((d) => ({ ...d, workout: { ...d.workout, notes: notes || null } }))
                }
                style={[apple.text.body, styles.notes, { color: colors.label }]}
              />
            </Section>
            {totals ? (
              <Section footer="Records and stats follow the edit, here and in every later workout. New sets with nothing entered are left out.">
                <ListRow title="Duration" value={clock(totals.duration_s)} />
                <ListRow title="Volume" value={volumeLabel(totals.volume_kg, unit)} />
                <ListRow title="Sets" value={String(totals.sets)} />
              </Section>
            ) : null}

            {exercises.map((e) => {
              // Archived exercises too: their sets keep the values they were logged with.
              const lib = snap.exercises.get(e.exercise_id);
              return (
                <ExerciseCard
                  key={e.id}
                  exercise={e}
                  title={e.exercise_title}
                  type={lib?.type ?? 'weight_reps'}
                  sets={ops.setsOf(draft, e.id)}
                  unit={unit}
                  distanceUnit={snap.prefs.distance}
                  previous={previous}
                  prsBySet={prs?.bySet ?? new Map()}
                  sessionPrs={prs?.byExercise.get(e.id) ?? []}
                  pinnedNote={null}
                  superset={e.superset_group !== null ? (names.get(e.superset_group) ?? null) : null}
                  substitutedFor={
                    e.substituted_for
                      ? (snap.exercises.get(e.substituted_for)?.title ?? 'the planned exercise')
                      : null
                  }
                  stopwatch={null}
                  onSetChange={(setId, patch) => apply((d) => ops.updateSet(d, setId, patch))}
                  setMenu={(id) =>
                    setItems(
                      draft.sets.find((x) => x.id === id)!,
                      {
                        change: (patch) => apply((d) => ops.updateSet(d, id, patch)),
                        copy: canAddSet(draft, e.id) ? () => apply((d) => ops.copySet(d, id, opCtx)) : null,
                        remove: () => apply((d) => ops.removeSet(d, id).writes),
                      },
                    )
                  }
                  onDeleteSet={(id) => apply((d) => ops.removeSet(d, id).writes)}
                  onAddSet={canAddSet(draft, e.id) ? () => apply((d) => ops.addSet(d, e.id, opCtx)) : null}
                  menu={exerciseItems(e, exercises, {
                    move: (by) => apply((d) => ops.moveExercise(d, e.id, by)),
                    superset: () => apply((d) => ops.toggleSuperset(d, e.id)),
                    remove: () => apply((d) => ops.removeExercise(d, e.id).writes),
                  })}
                  gym={workoutGym}
                  equipment={lib?.equipment ?? null}
                />
              );
            })}
            <AppButton
              title="Add Exercise"
              kind="tinted"
              disabled={!canAddExercise(draft)}
              onPress={() => setPicker(true)}
            />
            {!canAddExercise(draft) ? (
              <AppText variant="footnote" color="secondaryLabel" style={styles.hint}>
                {`A workout holds at most ${MAX_EXERCISES} exercises.`}
              </AppText>
            ) : null}
          </View>
        </ScrollView>

        {/* Over the page: it can be scrolled anywhere when Save is tapped. */}
        {error ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Hides this message"
            onPress={() => setError(null)}
            style={[
              styles.error,
              {
                bottom: insets.bottom + 8,
                backgroundColor: colors.secondaryGroupedBackground,
                borderColor: colors.separator,
              },
            ]}
          >
            <ErrorText>{error}</ErrorText>
          </Pressable>
        ) : null}

        <ExercisePicker
          visible={picker}
          title="Add Exercise"
          library={pickable(snap.library, snap.prefs)}
          catalogMissing={snap.catalogVersion === null}
          onClose={() => setPicker(false)}
          onCreate={(e) => live.createCustomExercise(e)}
          onPick={(ex) => {
            setPicker(false);
            apply((d) => ops.addExercise(d, ex, opCtx));
          }}
        />
      </View>
    </ScreenEdits.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 24 },
  notes: { minHeight: 88, paddingHorizontal: 16, paddingVertical: 14, textAlignVertical: 'top' },
  hint: { paddingHorizontal: 16, marginTop: -16 },
  error: {
    position: 'absolute',
    left: 16,
    right: 16,
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
});
