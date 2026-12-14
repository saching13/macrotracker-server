import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { SET_TYPES } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Button } from '../../ui';
import { SET_TYPE_NAME } from '../../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { ExercisePicker } from '../../workout/ui/exercise-picker';
import { ActionSheet, type SheetAction } from '../../workout/ui/sheet';
import * as ed from '../editor';
import { nextRoutinePosition } from '../list';
import { RoutineExerciseCard } from './routine-exercise';

type Picker = { mode: 'add' } | { mode: 'replace' | 'backup'; id: string } | null;

/** Edits a routine (or makes one, when `id` is new). */
export function RoutineEditor({ id, folderId }: { id: string; folderId: string | null }) {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap?.loaded) return <Loading title="Routine" />;
  const stored = ed.loadRoutine(snap, id);
  const folder = folderId && snap.folders.some((f) => f.id === folderId) ? folderId : null;
  return (
    <Editor
      key={id}
      live={live}
      snap={snap}
      stored={stored}
      fresh={ed.newRoutine(id, {
        folderId: folder,
        position: nextRoutinePosition(snap.folders, snap.routines, folder),
      })}
    />
  );
}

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
  const { colors, scheme } = useTheme();
  const router = useRouter();
  // The routine as it was when editing began (null: a new one): Save writes the difference.
  const [base, setBase] = useState(stored);
  const [draft, setDraft] = useState(stored ?? fresh);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [picker, setPicker] = useState<Picker>(null);
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [setMenu, setSetMenu] = useState<string | null>(null);
  const [folderMenu, setFolderMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [discarded, setDiscarded] = useState<(() => void) | null>(null);

  const dirty =
    base === null
      ? draft.exercises.length > 0 || !!draft.routine.title.trim()
      : ed.saveRoutineWrites(base, draft).length > 0;
  usePreventRemove(dirty && !done && !discarded, ({ repeat }) => setLeaving(() => repeat));
  useEffect(() => {
    if (done && router.canGoBack()) router.back();
  }, [done, router]);
  useEffect(() => {
    discarded?.();
  }, [discarded]);

  const titleOf = (exerciseId: string) => snap.library.get(exerciseId)?.title ?? 'Exercise';
  const exercises = ed.exercisesIn(draft);
  const names = ed.supersetNames(exercises);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setSaving(true);
    try {
      await fn();
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const save = () => {
    const problem = ed.checkRoutine(draft, titleOf);
    if (problem) return setError(problem);
    void run(async () => {
      await live.save(ed.saveRoutineWrites(base, draft));
      setBase(draft);
    });
  };

  const menuEx = exercises.find((e) => e.id === cardMenu) ?? null;
  const menuIndex = menuEx ? exercises.indexOf(menuEx) : -1;
  const cardActions: SheetAction[] = menuEx
    ? [
        {
          label: 'Move up',
          disabled: menuIndex === 0,
          onPress: () => setDraft(ed.moveExercise(draft, menuEx.id, -1)),
        },
        {
          label: 'Move down',
          disabled: menuIndex === exercises.length - 1,
          onPress: () => setDraft(ed.moveExercise(draft, menuEx.id, 1)),
        },
        menuEx.superset_group !== null
          ? { label: 'Remove from superset', onPress: () => setDraft(ed.toggleSuperset(draft, menuEx.id)) }
          : {
              label: 'Superset with next',
              disabled: menuIndex === exercises.length - 1,
              onPress: () => setDraft(ed.toggleSuperset(draft, menuEx.id)),
            },
        {
          label: 'Add a backup exercise',
          disabled: menuEx.alternates.length >= ed.MAX_ALTERNATES,
          afterClose: true,
          onPress: () => setPicker({ mode: 'backup', id: menuEx.id }),
        },
        {
          label: 'Replace exercise',
          afterClose: true,
          onPress: () => setPicker({ mode: 'replace', id: menuEx.id }),
        },
        {
          label: 'Remove exercise',
          tone: 'danger',
          onPress: () => setDraft(ed.removeExercise(draft, menuEx.id)),
        },
      ]
    : [];
  const menuSet = draft.sets.find((s) => s.id === setMenu) ?? null;
  const setActions: SheetAction[] = menuSet
    ? [
        ...SET_TYPES.map((t) => ({
          label: `${t === menuSet.type ? '✓ ' : ''}${SET_TYPE_NAME[t]}`,
          onPress: () => setDraft(ed.updateSet(draft, menuSet.id, { type: t })),
        })),
        { label: 'Delete set', tone: 'danger', onPress: () => setDraft(ed.removeSet(draft, menuSet.id)) },
      ]
    : [];
  const folderActions: SheetAction[] = [
    ...snap.folders.map((f) => ({
      label: `${draft.routine.folder_id === f.id ? '✓ ' : ''}${f.title}`,
      onPress: () => setDraft(ed.patchRoutine(draft, { folder_id: f.id })),
    })),
    {
      label: `${draft.routine.folder_id === null ? '✓ ' : ''}No folder`,
      onPress: () => setDraft(ed.patchRoutine(draft, { folder_id: null })),
    },
  ];
  const folderTitle = snap.folders.find((f) => f.id === draft.routine.folder_id)?.title ?? 'No folder';
  const pickerFor =
    picker && picker.mode !== 'add' ? draft.exercises.find((e) => e.id === picker.id) : undefined;

  return (
    <StackPage
      title={base ? 'Edit routine' : 'New routine'}
      headerRight={() => (
        <Pressable accessibilityRole="button" onPress={save} disabled={saving} hitSlop={8}>
          <Text
            style={[typography.body, { color: colors.kcal, fontWeight: '700', opacity: saving ? 0.4 : 1 }]}
          >
            Save
          </Text>
        </Pressable>
      )}
    >
      <TextInput
        accessibilityLabel="Routine name"
        value={draft.routine.title}
        placeholder="Routine name"
        maxLength={200}
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        onChangeText={(title) => setDraft(ed.patchRoutine(draft, { title }))}
        style={[typography.title, { color: colors.label, marginBottom: space.s }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Folder: ${folderTitle}`}
        onPress={() => setFolderMenu(true)}
        style={[styles.input, styles.folder, { backgroundColor: colors.tertiaryFill }]}
      >
        <Text style={[typography.body, { color: colors.secondaryLabel }]}>Folder</Text>
        <Text style={[typography.body, { color: colors.label }]}>{folderTitle}</Text>
      </Pressable>
      <TextInput
        accessibilityLabel="Routine notes"
        value={draft.routine.notes ?? ''}
        placeholder="Notes"
        maxLength={4000}
        multiline
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        onChangeText={(notes) => setDraft(ed.patchRoutine(draft, { notes: notes || null }))}
        style={[
          typography.body,
          styles.input,
          {
            minHeight: 72,
            marginTop: space.s,
            textAlignVertical: 'top',
            color: colors.label,
            backgroundColor: colors.tertiaryFill,
          },
        ]}
      />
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
            <RoutineExerciseCard
              key={e.id}
              exercise={e}
              title={titleOf(e.exercise_id)}
              type={lib?.type ?? 'weight_reps'}
              sets={ed.setsIn(draft, e.id)}
              unit={snap.prefs.unit}
              distanceUnit={snap.prefs.distance}
              superset={e.superset_group !== null ? (names.get(e.superset_group) ?? null) : null}
              backups={e.alternates.map((a) => ({ id: a, title: titleOf(a) }))}
              defaultRestSeconds={snap.prefs.defaultRestSeconds}
              onMenu={() => setCardMenu(e.id)}
              onSetChange={(setId, patch) => setDraft((d) => ed.updateSet(d, setId, patch))}
              onSetActions={setSetMenu}
              onAddSet={ed.canAddSet(draft, e.id) ? () => setDraft(ed.addSet(draft, e.id, randomUUID)) : null}
              onChange={(patch) => setDraft((d) => ed.patchExercise(d, e.id, patch))}
              onRemoveBackup={(a) => setDraft(ed.removeAlternate(draft, e.id, a))}
            />
          );
        })}
      </View>
      {exercises.length === 0 ? <Body secondary>Add the exercises this routine plans.</Body> : null}
      <View style={{ gap: space.m, marginTop: space.m }}>
        <Button
          title="Add exercise"
          tone="tonal"
          disabled={!ed.canAddExercise(draft)}
          onPress={() => setPicker({ mode: 'add' })}
        />
        {!ed.canAddExercise(draft) ? (
          <Body secondary>A routine holds at most {ed.MAX_EXERCISES} exercises.</Body>
        ) : null}
        <Button title={saving ? 'Saving…' : 'Save routine'} disabled={saving} onPress={save} />
        {base ? <Button title="Delete routine" tone="danger" onPress={() => setConfirmDelete(true)} /> : null}
      </View>

      <ActionSheet
        visible={menuEx !== null}
        onClose={() => setCardMenu(null)}
        title={menuEx ? titleOf(menuEx.exercise_id) : ''}
        actions={cardActions}
      />
      <ActionSheet
        visible={menuSet !== null}
        onClose={() => setSetMenu(null)}
        title="Set"
        actions={setActions}
      />
      <ActionSheet
        visible={folderMenu}
        onClose={() => setFolderMenu(false)}
        title="Folder"
        actions={folderActions}
      />
      <ActionSheet
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this routine? Workouts done from it are kept."
        actions={[
          {
            label: 'Delete routine',
            tone: 'danger',
            onPress: () => {
              if (base) void run(() => live.save(ed.deleteRoutineWrites(base)));
            },
          },
        ]}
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
        visible={picker !== null}
        title={
          picker?.mode === 'replace'
            ? 'Replace exercise'
            : picker?.mode === 'backup'
              ? 'Backup exercise'
              : 'Add exercise'
        }
        library={snap.library}
        catalogMissing={snap.catalogVersion === null}
        onClose={() => setPicker(null)}
        onCreate={(e) => live.createCustomExercise(e)}
        onPick={(ex) => {
          setPicker(null);
          if (!picker || picker.mode === 'add') setDraft(ed.addExercise(draft, ex, randomUUID));
          else if (pickerFor && picker.mode === 'replace')
            setDraft(ed.replaceExercise(draft, pickerFor.id, ex.id));
          else if (pickerFor) setDraft(ed.addAlternate(draft, pickerFor.id, ex.id));
        }}
      />
    </StackPage>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    borderRadius: radius.control,
  },
  folder: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
