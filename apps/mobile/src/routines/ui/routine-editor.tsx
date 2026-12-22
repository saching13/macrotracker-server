import { apple } from '@macrotracker/design-tokens';
import {
  AppButton,
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  Loading,
  type MenuItem,
  PickerRow,
  Section,
  useAppTheme,
  usePageBottomInset,
} from '@macrotracker/native-ui';
import { SET_TYPES } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { Stack, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, TextInput, View, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { SET_TYPE_TITLE } from '../../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { byPosition } from '../../workout/session';
import { type RoutineExerciseRow, type RoutineSetRow, pickable } from '../../workout/types';
import { ExercisePicker } from '../../workout/ui/exercise-picker';
import { type PendingEdits, ScreenEdits, flushEdits } from '../../workout/ui/number-cell';
import * as ed from '../editor';
import { nextRoutinePosition } from '../list';
import { NO_FOLDER } from '../open-folders';
import { RoutineExerciseCard } from './routine-exercise';

type Picker = { mode: 'add' } | { mode: 'replace' | 'backup'; id: string } | null;

/** Edits a routine (or makes one, when `id` is new), as a sheet with Cancel and Save. */
export function RoutineEditor({ id, folderId }: { id: string; folderId: string | null }) {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  if (!live || !snap?.loaded) {
    return (
      <>
        <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
        <Loading />
      </>
    );
  }
  const folder = folderId && snap.folders.some((f) => f.id === folderId) ? folderId : null;
  return (
    <Editor
      key={id}
      live={live}
      snap={snap}
      stored={ed.loadRoutine(snap, id)}
      fresh={ed.newRoutine(id, {
        folderId: folder,
        position: nextRoutinePosition(snap.folders, snap.routines, folder),
      })}
    />
  );
}

/** Whether a new routine has anything to lose. */
const started = (d: ed.RoutineDraft) =>
  d.exercises.length > 0 || !!d.routine.title.trim() || !!d.routine.notes?.trim();

function Editor({
  live,
  snap,
  stored,
  fresh,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  stored: ed.RoutineDraft | null;
  fresh: ed.RoutineDraft;
}) {
  const { colors, scheme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const pageInset = usePageBottomInset();
  // The routine as it was when editing began (null: a new one): Save writes the difference.
  const [base] = useState(stored);
  const [draft, setDraft] = useState(stored ?? fresh);
  // The draft as of the last change, ahead of the render: Save reads it after
  // committing what's still being typed (`edits`).
  const latest = useRef(draft);
  const change = (fn: (d: ed.RoutineDraft) => ed.RoutineDraft) => {
    latest.current = fn(latest.current);
    setDraft(latest.current);
  };
  const edits = useRef<PendingEdits>(new Set()).current;
  // A field was typed in and hasn't been left: its value may not be in the draft yet.
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [picker, setPicker] = useState<Picker>(null);

  const gone = base !== null && stored === null;
  const leave = useUnsavedChanges(typing || (base ? ed.routineEdited(base, draft) : started(draft)));
  // After the render that knows what was typed, so the guard does too.
  useEffect(() => {
    if (!closing) return;
    setClosing(false);
    router.back();
  }, [closing, router]);
  /** Puts what's still being typed (the keyboard is open) in the draft. */
  const flush = () => {
    flushEdits(edits);
    setTyping(false);
  };
  const cancel = () => {
    flush();
    setClosing(true);
  };

  const titleOf = (exerciseId: string) => snap.library.get(exerciseId)?.title ?? 'Exercise';
  const exercises = ed.exercisesIn(draft);
  const names = ed.supersetNames(exercises);

  const save = async () => {
    flush();
    // The message shows at the bottom of the screen, where the keyboard would cover it.
    Keyboard.dismiss();
    const next = latest.current;
    const problem = ed.checkRoutine(next, titleOf);
    setError(problem);
    // Deleted on another phone: saving the difference would bring back a part of it.
    if (problem || (base && !ed.loadRoutine(live.getSnapshot(), base.routine.id))) return;
    setSaving(true);
    try {
      await live.save(ed.saveRoutineWrites(base, next));
      leave(() => router.back());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };
  const moveTo = (folderId: string | null) => {
    const { folders, routines } = live.getSnapshot();
    change((d) => ed.moveRoutineDraft(d, folderId, { folders, routines, stored: base?.routine ?? null }));
  };

  const exerciseMenu = (e: RoutineExerciseRow): MenuItem[] => {
    const last = exercises.at(-1)?.id === e.id;
    const grouped = e.superset_group !== null;
    return [
      {
        key: 'backup',
        title: 'Add Backup Exercise',
        icon: 'add',
        disabled: e.alternates.length >= ed.MAX_ALTERNATES,
        onPress: () => setPicker({ mode: 'backup', id: e.id }),
      },
      {
        key: 'replace',
        title: 'Replace',
        icon: 'swap',
        onPress: () => setPicker({ mode: 'replace', id: e.id }),
      },
      {
        key: 'up',
        title: 'Move Up',
        icon: 'up',
        section: 1,
        disabled: exercises[0]?.id === e.id,
        onPress: () => change((d) => ed.moveExercise(d, e.id, -1)),
      },
      {
        key: 'down',
        title: 'Move Down',
        icon: 'down',
        section: 1,
        disabled: last,
        onPress: () => change((d) => ed.moveExercise(d, e.id, 1)),
      },
      {
        key: 'superset',
        title: grouped ? 'Remove from Superset' : 'Superset with Next',
        icon: 'link',
        section: 1,
        disabled: !grouped && last,
        onPress: () => change((d) => ed.toggleSuperset(d, e.id)),
      },
      {
        key: 'remove',
        title: 'Remove',
        icon: 'trash',
        destructive: true,
        section: 2,
        onPress: () => change((d) => ed.removeExercise(d, e.id)),
      },
    ];
  };
  const removeSet = (id: string) => change((d) => ed.removeSet(d, id));
  const setMenu = (set: RoutineSetRow | undefined): MenuItem[] =>
    set
      ? [
          ...SET_TYPES.map((t) => ({
            key: t,
            title: SET_TYPE_TITLE[t],
            checked: t === set.type,
            onPress: () => change((d) => ed.updateSet(d, set.id, { type: t })),
          })),
          {
            key: 'delete',
            title: 'Delete Set',
            icon: 'trash',
            destructive: true,
            section: 1,
            onPress: () => removeSet(set.id),
          },
        ]
      : [];

  // The stored folder may have been deleted on another phone.
  const folder = snap.folders.find((f) => f.id === draft.routine.folder_id)?.id ?? NO_FOLDER;
  const problem = gone ? 'This routine was deleted.' : error;
  // A field's events reach the views around it; View's own types leave `onChange` out.
  const watchTyping = { onChange: () => setTyping(true), onBlur: () => setTyping(false) } as ViewProps;

  return (
    <ScreenEdits.Provider value={edits}>
      <Stack.Screen options={{ title: base ? 'Edit Routine' : 'New Routine' }} />
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: saving, onPress: cancel }]} />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: saving || gone, onPress: () => void save() }]}
      />
      <View style={[styles.screen, { backgroundColor: colors.groupedBackground }]}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: pageInset + (problem ? 96 : 32) }}
        >
          <View {...watchTyping} testID="routine-form" style={styles.content}>
            <Section>
              <FieldRow
                title="Name"
                value={draft.routine.title}
                placeholder="Routine Name"
                maxLength={200}
                keyboardAppearance={scheme}
                onChangeText={(title) => change((d) => ed.patchRoutine(d, { title }))}
              />
              <PickerRow
                title="Folder"
                value={folder}
                choices={[
                  ...byPosition(snap.folders).map((f) => ({ value: f.id, label: f.title })),
                  { value: NO_FOLDER, label: 'No Folder' },
                ]}
                onChange={(to) => moveTo(to === NO_FOLDER ? null : to)}
              />
              <TextInput
                accessibilityLabel="Notes"
                value={draft.routine.notes ?? ''}
                placeholder="Notes"
                maxLength={4000}
                multiline
                placeholderTextColor={colors.tertiaryLabel}
                keyboardAppearance={scheme}
                onChangeText={(notes) => change((d) => ed.patchRoutine(d, { notes: notes || null }))}
                style={[apple.text.body, styles.notes, { color: colors.label }]}
              />
            </Section>

            {exercises.map((e) => {
              const sets = ed.setsIn(draft, e.id);
              return (
                <RoutineExerciseCard
                  key={e.id}
                  exercise={e}
                  title={titleOf(e.exercise_id)}
                  type={snap.library.get(e.exercise_id)?.type ?? 'weight_reps'}
                  sets={sets}
                  unit={snap.prefs.unit}
                  distanceUnit={snap.prefs.distance}
                  superset={e.superset_group !== null ? (names.get(e.superset_group) ?? null) : null}
                  backups={e.alternates.map((a) => ({ id: a, title: titleOf(a) }))}
                  defaultRestSeconds={snap.prefs.defaultRestSeconds}
                  menu={exerciseMenu(e)}
                  setMenu={(id) => setMenu(sets.find((s) => s.id === id))}
                  onSetChange={(id, patch) => change((d) => ed.updateSet(d, id, patch))}
                  onDeleteSet={removeSet}
                  onAddSet={
                    ed.canAddSet(draft, e.id) ? () => change((d) => ed.addSet(d, e.id, randomUUID)) : null
                  }
                  onChange={(patch) => change((d) => ed.patchExercise(d, e.id, patch))}
                  onRemoveBackup={(a) => change((d) => ed.removeAlternate(d, e.id, a))}
                />
              );
            })}
            {exercises.length === 0 ? (
              <AppText variant="footnote" color="secondaryLabel" style={styles.hint}>
                Add the exercises this routine plans.
              </AppText>
            ) : null}
            <AppButton
              title="Add Exercise"
              kind="tinted"
              disabled={!ed.canAddExercise(draft)}
              onPress={() => setPicker({ mode: 'add' })}
            />
            {ed.canAddExercise(draft) ? null : (
              <AppText variant="footnote" color="secondaryLabel" style={styles.hint}>
                {`A routine holds at most ${ed.MAX_EXERCISES} exercises.`}
              </AppText>
            )}
          </View>
        </ScrollView>
        {problem ? (
          // Over the page, so it's seen from anywhere in a long routine.
          <View
            pointerEvents="none"
            style={[
              styles.problem,
              {
                bottom: insets.bottom + 8,
                backgroundColor: colors.secondaryGroupedBackground,
                borderColor: colors.separator,
              },
            ]}
          >
            <ErrorText>{problem}</ErrorText>
          </View>
        ) : null}
      </View>

      <ExercisePicker
        visible={picker !== null}
        title={
          picker?.mode === 'replace'
            ? 'Replace Exercise'
            : picker?.mode === 'backup'
              ? 'Backup Exercise'
              : 'Add Exercise'
        }
        library={pickable(snap.library, snap.prefs)}
        catalogMissing={snap.catalogVersion === null}
        onClose={() => setPicker(null)}
        onCreate={(e) => live.createCustomExercise(e)}
        onPick={(ex) => {
          setPicker(null);
          if (!picker || picker.mode === 'add') change((d) => ed.addExercise(d, ex, randomUUID));
          else if (picker.mode === 'replace') change((d) => ed.replaceExercise(d, picker.id, ex.id));
          else change((d) => ed.addAlternate(d, picker.id, ex.id));
        }}
      />
    </ScreenEdits.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 16 },
  notes: { minHeight: 88, paddingHorizontal: 16, paddingVertical: 12, textAlignVertical: 'top' },
  hint: { paddingHorizontal: 16 },
  problem: {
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
