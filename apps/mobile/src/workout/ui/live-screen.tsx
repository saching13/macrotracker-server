import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { usePageBottomInset } from '@macrotracker/native-ui';
import { SET_TYPES } from '@macrotracker/shared';
import { useKeepAwake } from 'expo-keep-awake';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCloseLive } from '../../navigation/close-live';
import { useTheme } from '../../theme';
import { Body, Button, Card, Orb } from '../../ui';
import { isStale } from '../derive';
import { SET_TYPE_NAME } from '../fields';
import type { LiveSnapshot, LiveWorkout } from '../live';
import { useLiveWorkout } from '../provider';
import { exercisesOf, setsOf } from '../session';
import { pickable } from '../types';
import { ExerciseCard } from './exercise-card';
import { ExercisePicker } from './exercise-picker';
import { RestBar } from './rest-bar';
import { ActionSheet, type SheetAction, Sheet } from './sheet';
import { type PendingEdits, ScreenEdits, flushEdits, usePendingEdit } from './number-cell';
import { NextTargets, PrList, Stats } from './summary';
import { useNow } from './use-now';

/** The screen stays on while a session is open. */
function StayAwake() {
  useKeepAwake('live-workout');
  return null;
}

type Picker = { mode: 'add' } | { mode: 'swap'; exerciseId: string } | null;

export function LiveScreen() {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap || !snap.loaded) {
    return (
      <View style={styles.center}>
        <Orb />
      </View>
    );
  }
  if (!snap.session) return <NoSession live={live} snap={snap} />;
  return <Session live={live} snap={snap} />;
}

function Page({ children, title }: { children: ReactNode; title: string }) {
  const { colors } = useTheme();
  const bottom = usePageBottomInset();
  return (
    <ScrollView
      style={{ backgroundColor: colors.groupedBackground }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingHorizontal: space.l,
        paddingBottom: bottom + space.xl * 2,
      }}
    >
      <Text
        accessibilityRole="header"
        style={[typography.largeTitle, { color: colors.label, marginBottom: space.m }]}
      >
        {title}
      </Text>
      {children}
    </ScrollView>
  );
}

function NoSession({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const { colors } = useTheme();
  const close = useCloseLive();
  const f = snap.finished;
  // Discarded, or done with the summary: there's nothing left to show.
  useEffect(() => {
    if (!f) close();
  }, [f, close]);
  if (f) {
    return (
      <Page title="Workout saved">
        <Card>
          <View style={{ padding: space.l, gap: space.m }}>
            <Text style={[typography.title, { color: colors.label }]}>{f.title}</Text>
            <Stats durationS={f.durationS} volumeKg={f.volumeKg} sets={f.sets} unit={snap.prefs.unit} />
            <PrList prs={f.prs} />
            {f.next ? <NextTargets plan={f.next} unit={snap.prefs.unit} /> : null}
          </View>
        </Card>
        <View style={{ marginTop: space.xl }}>
          <Button title="Done" onPress={() => live.dismissFinished()} />
        </View>
      </Page>
    );
  }
  return null;
}

/** The workout's name, edited in place. An empty name puts the old one back. */
function TitleField({ value, onRename }: { value: string; onRename: (title: string) => void }) {
  const { colors, scheme } = useTheme();
  const [title, setTitle] = useState(value);
  useEffect(() => setTitle(value), [value]);
  const commit = () => {
    const next = title.trim();
    if (next && next !== value) onRename(next);
    else setTitle(value);
  };
  usePendingEdit(commit);
  return (
    <TextInput
      accessibilityLabel="Workout title"
      value={title}
      onChangeText={setTitle}
      onBlur={commit}
      keyboardAppearance={scheme}
      style={[typography.largeTitle, { color: colors.label, marginBottom: space.s }]}
    />
  );
}

function Session({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const now = useNow(true);
  const session = snap.session!;
  const unit = snap.prefs.unit;
  const [picker, setPicker] = useState<Picker>(null);
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [setMenu, setSetMenu] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const edits = useRef<PendingEdits>(new Set()).current;
  // Closing the screen (Minimize, Android's Back) saves what's being typed: no
  // blur is promised then. A layout cleanup runs before the fields leave
  // `edits`. A finished or discarded workout has nothing left to save to.
  useLayoutEffect(
    () => () => {
      if (live.getSnapshot().session) flushEdits(edits);
    },
    [live, edits],
  );
  const openFinish = () => {
    flushEdits(edits);
    setFinishing(true);
  };

  // The undo offer lasts a few seconds.
  useEffect(() => {
    if (!snap.undo) return;
    const id = setTimeout(() => live.dismissUndo(), 6000);
    return () => clearTimeout(id);
  }, [snap.undo, live]);

  const exercises = exercisesOf(session);
  const totals = live.totals(now);
  const supersetName = useMemo(() => {
    const names = new Map<number, string>();
    for (const e of exercises) {
      if (e.superset_group !== null && !names.has(e.superset_group)) {
        names.set(e.superset_group, `Superset ${String.fromCharCode(65 + names.size)}`);
      }
    }
    return names;
  }, [exercises]);

  const menuEx = exercises.find((e) => e.id === cardMenu) ?? null;
  const menuIndex = menuEx ? exercises.indexOf(menuEx) : -1;
  const cardActions: SheetAction[] = menuEx
    ? [
        { label: 'Move up', onPress: () => void live.moveExercise(menuEx.id, -1), disabled: menuIndex === 0 },
        {
          label: 'Move down',
          onPress: () => void live.moveExercise(menuEx.id, 1),
          disabled: menuIndex === exercises.length - 1,
        },
        menuEx.superset_group !== null
          ? { label: 'Remove from superset', onPress: () => void live.toggleSuperset(menuEx.id) }
          : {
              label: 'Superset with next',
              onPress: () => void live.toggleSuperset(menuEx.id),
              disabled: menuIndex === exercises.length - 1,
            },
        {
          label: 'Swap exercise',
          onPress: () => setPicker({ mode: 'swap', exerciseId: menuEx.id }),
          afterClose: true,
          disabled: setsOf(session, menuEx.id).some((s) => s.completed_at !== null),
        },
        { label: 'Remove exercise', tone: 'danger', onPress: () => void live.removeExercise(menuEx.id) },
      ]
    : [];

  const menuSet = session.sets.find((s) => s.id === setMenu) ?? null;
  const setActions: SheetAction[] = menuSet
    ? [
        ...SET_TYPES.map((t) => ({
          label: `${t === menuSet.type ? '✓ ' : ''}${SET_TYPE_NAME[t]}`,
          onPress: () => void live.updateSet(menuSet.id, { type: t }),
        })),
        { label: 'Copy set', onPress: () => void live.copySet(menuSet.id) },
        { label: 'Delete set', tone: 'danger', onPress: () => void live.removeSet(menuSet.id) },
      ]
    : [];

  const stale = isStale(session, now);
  const swapping = picker?.mode === 'swap' ? picker.exerciseId : null;
  const floatBottom = insets.bottom + space.s;

  return (
    <ScreenEdits.Provider value={edits}>
      <View style={{ flex: 1, backgroundColor: colors.groupedBackground }}>
        <StayAwake />
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: space.l,
            paddingBottom: floatBottom + (snap.rest ? 120 : 0) + space.xl * 2,
          }}
        >
          <TitleField value={session.workout.title} onRename={(title) => void live.rename({ title })} />
          {totals ? (
            <Stats durationS={totals.duration_s} volumeKg={totals.volume_kg} sets={totals.sets} unit={unit} />
          ) : null}

          {stale ? (
            <View style={[styles.banner, { backgroundColor: colors.secondaryGroupedBackground }]}>
              <Body>This workout has been open for over 4 hours. Finish it, or discard it?</Body>
              <View style={styles.buttons}>
                <Button title="Finish" onPress={openFinish} />
                <Button title="Discard" tone="danger" onPress={() => setConfirmDiscard(true)} />
              </View>
            </View>
          ) : null}

          {snap.error ? (
            <Pressable
              onPress={() => live.clearError()}
              style={[styles.banner, { backgroundColor: colors.fill }]}
            >
              <Text style={[typography.footnote, { color: colors.danger }]}>Not saved: {snap.error}</Text>
            </Pressable>
          ) : null}

          <View style={{ marginTop: space.l }}>
            {exercises.map((e) => {
              const info = live.infoFor(e.id);
              const lib = snap.library.get(e.exercise_id);
              const planned = e.substituted_for
                ? (snap.library.get(e.substituted_for)?.title ?? 'the planned exercise')
                : null;
              return (
                <ExerciseCard
                  key={e.id}
                  exercise={e}
                  title={e.exercise_title}
                  type={info.type}
                  sets={setsOf(session, e.id)}
                  unit={unit}
                  distanceUnit={snap.prefs.distance}
                  previous={snap.previous}
                  prsBySet={snap.prs.bySet}
                  sessionPrs={snap.prs.byExercise.get(e.id) ?? []}
                  pinnedNote={lib?.pinned_note ?? null}
                  superset={e.superset_group !== null ? (supersetName.get(e.superset_group) ?? null) : null}
                  substitutedFor={planned}
                  stopwatch={
                    snap.stopwatch &&
                    session.sets.some((s) => s.id === snap.stopwatch!.setId && s.workout_exercise_id === e.id)
                      ? {
                          setId: snap.stopwatch.setId,
                          elapsedS: Math.max(0, (now - snap.stopwatch.startedAt) / 1000),
                        }
                      : null
                  }
                  onSetChange={(id, patch) => void live.updateSet(id, patch)}
                  onToggleSet={(id) => void live.toggleSet(id)}
                  onSetActions={setSetMenu}
                  onStopwatch={(id) =>
                    void (snap.stopwatch?.setId === id ? live.stopStopwatch() : live.startStopwatch(id))
                  }
                  onAddSet={() => void live.addSet(e.id)}
                  onWarmups={() => void live.addWarmups(e.id)}
                  gym={snap.prefs.gym}
                  equipment={info.equipment}
                  onMenu={() => setCardMenu(e.id)}
                  onPinnedNote={(note) => void live.setPinnedNote(e.exercise_id, note)}
                />
              );
            })}
          </View>

          <View style={{ gap: space.m, marginTop: space.s }}>
            <Button title="Add exercise" tone="tonal" onPress={() => setPicker({ mode: 'add' })} />
            <Button title="Finish workout" testID="finish-workout" onPress={openFinish} />
            <Button title="Discard workout" tone="danger" onPress={() => setConfirmDiscard(true)} />
          </View>
        </ScrollView>

        <View style={[styles.float, { bottom: floatBottom }]} pointerEvents="box-none">
          {snap.undo ? (
            <View style={[styles.toast, { backgroundColor: colors.label }]}>
              <Text style={[typography.body, { color: colors.secondaryGroupedBackground, flex: 1 }]}>
                {snap.undo.label}
              </Text>
              <Pressable accessibilityRole="button" onPress={() => void live.undo()} hitSlop={8}>
                <Text style={[typography.body, { color: colors.kcal, fontWeight: '700' }]}>Undo</Text>
              </Pressable>
            </View>
          ) : null}
          {snap.rest ? (
            <RestBar
              timer={snap.rest}
              now={now}
              onAdjust={(sign) => void live.adjustRest(sign)}
              onSkip={() => void live.skipRest()}
            />
          ) : null}
        </View>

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
          visible={confirmDiscard}
          onClose={() => setConfirmDiscard(false)}
          title="Discard this workout?"
          actions={[
            {
              label: 'Discard workout',
              tone: 'danger',
              onPress: () => void live.discard(),
              // Discarding closes this screen, which must not happen under a closing sheet.
              afterClose: true,
            },
          ]}
        />
        <ExercisePicker
          visible={picker !== null}
          title={picker?.mode === 'swap' ? 'Swap exercise' : 'Add exercise'}
          library={pickable(snap.library, snap.prefs)}
          suggestions={swapping ? live.backupsFor(swapping) : []}
          catalogMissing={snap.catalogVersion === null}
          onClose={() => setPicker(null)}
          onCreate={(e) => live.createCustomExercise(e)}
          onPick={(ex) => {
            setPicker(null);
            void (swapping ? live.swapExercise(swapping, ex.id) : live.addExercise(ex.id));
          }}
        />
        <FinishSheet live={live} snap={snap} visible={finishing} onClose={() => setFinishing(false)} />
      </View>
    </ScreenEdits.Provider>
  );
}

function FinishSheet({
  live,
  snap,
  visible,
  onClose,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  visible: boolean;
  onClose: () => void;
}) {
  const { colors, scheme } = useTheme();
  const session = snap.session!;
  const [title, setTitle] = useState(session.workout.title);
  const [notes, setNotes] = useState(session.workout.notes ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) {
      setTitle(session.workout.title);
      setNotes(session.workout.notes ?? '');
    }
  }, [visible, session.workout.title, session.workout.notes]);
  const summary = visible ? live.summary() : null;
  const undone = session.sets.filter((s) => s.completed_at === null).length;
  return (
    <Sheet visible={visible} onClose={onClose} title="Finish workout" tall>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {summary ? (
          <>
            <Stats
              durationS={summary.durationS}
              volumeKg={summary.volumeKg}
              sets={summary.sets}
              unit={snap.prefs.unit}
            />
            <PrList prs={summary.prs} />
          </>
        ) : null}
        <TextInput
          accessibilityLabel="Title"
          value={title}
          onChangeText={setTitle}
          placeholder="Title"
          placeholderTextColor={colors.tertiaryLabel}
          keyboardAppearance={scheme}
          style={[
            typography.body,
            styles.input,
            { color: colors.label, backgroundColor: colors.tertiaryFill },
          ]}
        />
        <TextInput
          accessibilityLabel="Notes"
          value={notes}
          onChangeText={setNotes}
          placeholder="Notes"
          placeholderTextColor={colors.tertiaryLabel}
          keyboardAppearance={scheme}
          multiline
          style={[
            typography.body,
            styles.input,
            {
              minHeight: 96,
              color: colors.label,
              backgroundColor: colors.tertiaryFill,
              textAlignVertical: 'top',
            },
          ]}
        />
        {undone > 0 ? (
          <Text style={[typography.footnote, { color: colors.secondaryLabel, marginTop: space.s }]}>
            {undone === 1 ? '1 set not done is' : `${undone} sets not done are`} left out.
          </Text>
        ) : null}
        <View style={[styles.buttons, { marginTop: space.xl }]}>
          <Button title="Keep going" tone="tonal" onPress={onClose} />
          <Button
            title="Save workout"
            testID="save-workout"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void live.finish({ title, notes: notes || null }).finally(() => {
                setBusy(false);
                onClose();
              });
            }}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  banner: {
    borderRadius: radius.card,
    padding: space.l,
    gap: space.m,
    marginTop: space.l,
  },
  buttons: { flexDirection: 'row', gap: space.m, justifyContent: 'flex-end' },
  float: {
    position: 'absolute',
    left: space.l,
    right: space.l,
    gap: space.s,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingHorizontal: space.l,
    minHeight: layout.minTouch,
    borderRadius: radius.card,
  },
  input: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    borderRadius: radius.control,
    marginTop: space.m,
  },
});
