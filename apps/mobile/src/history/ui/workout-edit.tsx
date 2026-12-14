import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { SET_TYPES } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { supersetNames } from '../../routines/editor';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Button } from '../../ui';
import { previousBySet } from '../../workout/derive';
import { SET_TYPE_NAME } from '../../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import * as ops from '../../workout/session';
import type { Session } from '../../workout/types';
import { ExerciseCard } from '../../workout/ui/exercise-card';
import { ExercisePicker } from '../../workout/ui/exercise-picker';
import { ActionSheet, type SheetAction } from '../../workout/ui/sheet';
import { Stats } from '../../workout/ui/summary';
import {
  MAX_EXERCISES,
  canAddExercise,
  canAddSet,
  checkDraft,
  deviceClock,
  pastPrs,
  pastTotals,
  retime,
  saveWrites,
  sessionOf,
  timesOf,
  type WorkoutTimes,
} from '../edit';
import { useHistory } from './use-history';

/** Editing a finished workout: values, sets, exercises, title, notes, date and times. */
export function WorkoutEdit({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap?.loaded) return <Loading title="Edit workout" />;
  const original = sessionOf(snap.past, id);
  if (!original) {
    return (
      <StackPage title="Edit workout">
        <Body secondary>This workout isn’t on this phone any more.</Body>
      </StackPage>
    );
  }
  return <Editor key={id} live={live} snap={snap} original={original} />;
}

function Editor({ live, snap, original }: { live: LiveWorkout; snap: LiveSnapshot; original: Session }) {
  const { colors, scheme } = useTheme();
  const router = useRouter();
  const data = useHistory(snap);
  // The workout as it was when editing began: Save writes the difference from it.
  const [base] = useState(original);
  const [draft, setDraft] = useState<Session>(original);
  const [times, setTimes] = useState<WorkoutTimes>(() => timesOf(original.workout, deviceClock));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [picker, setPicker] = useState(false);
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [setMenu, setSetMenu] = useState<string | null>(null);
  // Leaving with unsaved changes: the blocked navigation, until confirmed (then `discarded`).
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [discarded, setDiscarded] = useState<(() => void) | null>(null);

  const baseTimes = useMemo(() => timesOf(base.workout, deviceClock), [base]);
  const dirty =
    saveWrites(base, draft).length > 0 ||
    times.date !== baseTimes.date ||
    times.start !== baseTimes.start ||
    times.end !== baseTimes.end;
  usePreventRemove(dirty && !saved && !discarded, ({ repeat }) => setLeaving(() => repeat));
  useEffect(() => {
    if (saved && router.canGoBack()) router.back();
  }, [saved, router]);
  useEffect(() => discarded?.(), [discarded]);

  const ctx = data?.ctx;
  const prs = useMemo(() => (ctx ? pastPrs(draft, snap.history, ctx) : null), [draft, snap.history, ctx]);
  const previous = useMemo(() => previousBySet(draft, snap.history), [draft, snap.history]);
  const opCtx = { uuid: randomUUID, now: Date.now };
  const apply = (writes: ops.Writes) => {
    if (writes.length) setDraft((d) => ops.applyWrites(d, writes));
  };
  const unit = snap.prefs.unit;
  const exercises = ops.exercisesOf(draft);
  const names = supersetNames(exercises);
  const retimed = retime(draft.workout, times, deviceClock);
  const totals = ctx
    ? pastTotals('workout' in retimed ? { ...draft, workout: retimed.workout } : draft, ctx)
    : null;

  const save = async () => {
    setError(null);
    if ('error' in retimed) return setError(retimed.error);
    const next = { ...draft, workout: retimed.workout };
    const problem = checkDraft(next);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      await live.save(saveWrites(base, next));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const menuEx = exercises.find((e) => e.id === cardMenu) ?? null;
  const menuIndex = menuEx ? exercises.indexOf(menuEx) : -1;
  const cardActions: SheetAction[] = menuEx
    ? [
        {
          label: 'Move up',
          onPress: () => apply(ops.moveExercise(draft, menuEx.id, -1)),
          disabled: menuIndex === 0,
        },
        {
          label: 'Move down',
          onPress: () => apply(ops.moveExercise(draft, menuEx.id, 1)),
          disabled: menuIndex === exercises.length - 1,
        },
        menuEx.superset_group !== null
          ? { label: 'Remove from superset', onPress: () => apply(ops.toggleSuperset(draft, menuEx.id)) }
          : {
              label: 'Superset with next',
              onPress: () => apply(ops.toggleSuperset(draft, menuEx.id)),
              disabled: menuIndex === exercises.length - 1,
            },
        {
          label: 'Remove exercise',
          tone: 'danger',
          onPress: () => apply(ops.removeExercise(draft, menuEx.id).writes),
        },
      ]
    : [];
  const menuSet = draft.sets.find((s) => s.id === setMenu) ?? null;
  const setActions: SheetAction[] = menuSet
    ? [
        ...SET_TYPES.map((t) => ({
          label: `${t === menuSet.type ? '✓ ' : ''}${SET_TYPE_NAME[t]}`,
          onPress: () => apply(ops.updateSet(draft, menuSet.id, { type: t })),
        })),
        {
          label: 'Copy set',
          onPress: () => apply(ops.copySet(draft, menuSet.id, opCtx)),
          disabled: !canAddSet(draft, menuSet.workout_exercise_id),
        },
        {
          label: 'Delete set',
          tone: 'danger',
          onPress: () => apply(ops.removeSet(draft, menuSet.id).writes),
        },
      ]
    : [];

  const input = [
    typography.body,
    styles.input,
    { color: colors.label, backgroundColor: colors.tertiaryFill },
  ];
  const timeField = (key: keyof WorkoutTimes, label: string, placeholder: string, flex = 1) => (
    <View style={{ flex }}>
      <Text style={[typography.caption, { color: colors.secondaryLabel, marginBottom: space.xs }]}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        value={times[key]}
        placeholder={placeholder}
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
        onChangeText={(t) => setTimes((x) => ({ ...x, [key]: t }))}
        style={input}
      />
    </View>
  );

  return (
    <StackPage
      title="Edit workout"
      headerRight={() => (
        <Pressable accessibilityRole="button" onPress={() => void save()} disabled={saving} hitSlop={8}>
          <Text
            style={[typography.body, { color: colors.kcal, fontWeight: '700', opacity: saving ? 0.4 : 1 }]}
          >
            Save
          </Text>
        </Pressable>
      )}
    >
      <TextInput
        accessibilityLabel="Workout title"
        value={draft.workout.title}
        maxLength={200}
        onChangeText={(title) => setDraft((d) => ({ ...d, workout: { ...d.workout, title } }))}
        keyboardAppearance={scheme}
        style={[typography.title, { color: colors.label, marginBottom: space.s }]}
      />
      <View style={styles.row}>
        {timeField('date', 'Date', 'YYYY-MM-DD', 1.6)}
        {timeField('start', 'Start', 'HH:MM')}
        {timeField('end', 'End', 'HH:MM')}
      </View>
      <TextInput
        accessibilityLabel="Notes"
        value={draft.workout.notes ?? ''}
        placeholder="Notes"
        maxLength={4000}
        multiline
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        onChangeText={(notes) => setDraft((d) => ({ ...d, workout: { ...d.workout, notes: notes || null } }))}
        style={[...input, { minHeight: 72, textAlignVertical: 'top', marginTop: space.m }]}
      />
      {totals ? (
        <View style={{ marginTop: space.m }}>
          <Stats durationS={totals.duration_s} volumeKg={totals.volume_kg} sets={totals.sets} unit={unit} />
        </View>
      ) : null}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[typography.footnote, { color: colors.danger, marginTop: space.m }]}
        >
          {error}
        </Text>
      ) : null}

      <View style={{ marginTop: space.l }}>
        {exercises.map((e) => {
          const lib = snap.library.get(e.exercise_id);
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
                  ? (snap.library.get(e.substituted_for)?.title ?? 'the planned exercise')
                  : null
              }
              stopwatch={null}
              onSetChange={(setId, patch) => apply(ops.updateSet(draft, setId, patch))}
              onSetActions={setSetMenu}
              onAddSet={canAddSet(draft, e.id) ? () => apply(ops.addSet(draft, e.id, opCtx)) : null}
              onMenu={() => setCardMenu(e.id)}
            />
          );
        })}
      </View>
      <View style={{ gap: space.m }}>
        <Button
          title="Add exercise"
          tone="tonal"
          disabled={!canAddExercise(draft)}
          onPress={() => setPicker(true)}
        />
        {!canAddExercise(draft) ? (
          <Body secondary>A workout holds at most {MAX_EXERCISES} exercises.</Body>
        ) : null}
        <Button title={saving ? 'Saving…' : 'Save changes'} disabled={saving} onPress={() => void save()} />
      </View>
      <Text style={[typography.footnote, { color: colors.secondaryLabel, marginTop: space.m }]}>
        Records and stats follow the edit, here and in every later workout. New sets with nothing entered are
        left out.
      </Text>

      <ActionSheet
        visible={menuEx !== null}
        onClose={() => setCardMenu(null)}
        title={menuEx?.exercise_title ?? ''}
        actions={cardActions}
      />
      <ActionSheet
        visible={menuSet !== null}
        onClose={() => setSetMenu(null)}
        title="Set"
        actions={setActions}
      />
      <ActionSheet
        visible={leaving !== null}
        onClose={() => setLeaving(null)}
        title="Discard your changes?"
        actions={[
          {
            label: 'Discard changes',
            tone: 'danger',
            onPress: () => {
              setDiscarded(() => leaving);
              setLeaving(null);
            },
          },
        ]}
      />
      <ExercisePicker
        visible={picker}
        library={snap.library}
        catalogMissing={snap.catalogVersion === null}
        onClose={() => setPicker(false)}
        onCreate={(e) => live.createCustomExercise(e)}
        onPick={(ex) => {
          setPicker(false);
          apply(ops.addExercise(draft, ex, opCtx));
        }}
      />
    </StackPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.s },
  input: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderRadius: radius.control,
  },
});
