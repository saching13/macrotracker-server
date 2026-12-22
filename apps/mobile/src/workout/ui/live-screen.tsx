import {
  AppButton,
  AppText,
  ErrorText,
  HeaderActions,
  Icon,
  ListRow,
  Loading,
  Menu,
  type MenuItem,
  Page,
  Section,
  confirm,
  useAppTheme,
  useKeyboardRoom,
  usePageBottomInset,
  useTextPrompt,
  closeOpenSwipe,
} from '@macrotracker/native-ui';
import { useKeepAwake } from 'expo-keep-awake';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCloseLive } from '../../navigation/close-live';
import { isStale } from '../derive';
import { FIELDS, clock } from '../fields';
import type { LiveSnapshot, LiveWorkout } from '../live';
import { useLiveWorkout } from '../provider';
import { exercisesOf, setsOf } from '../session';
import { pickable } from '../types';
import { ExerciseCard } from './exercise-card';
import { ExercisePicker } from './exercise-picker';
import { type PendingEdits, ScreenEdits, flushEdits } from './number-cell';
import { RestBar } from './rest-bar';
import type { Effort } from './set-row';
import { NextTargets, PrList, Stats, volumeLabel } from './summary';
import { useNow } from './use-now';
import { exerciseItems, setItems } from './workout-menus';

/** The screen stays on while a session is open. */
function StayAwake() {
  useKeepAwake('live-workout');
  return null;
}

type Picker = { mode: 'add' } | { mode: 'swap'; exerciseId: string } | null;

/** RPE or RIR by workout exercise, kept while the app runs: minimizing unmounts the screen. */
const efforts = new Map<string, Effort>();

export function LiveScreen() {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap || !snap.loaded) return <Loading />;
  if (!snap.session) return <NoSession live={live} snap={snap} />;
  return <InSession live={live} snap={snap} />;
}

function NoSession({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const close = useCloseLive();
  const f = snap.finished;
  // Discarded, or done with the summary: there's nothing left to show.
  // Only from the front: with Finish still over it, closing would take that
  // instead, and this would stay behind, empty.
  useFocusEffect(
    useCallback(() => {
      if (!f) close();
    }, [f, close]),
  );
  if (!f) return null;
  return (
    <>
      {/* Options add up over a screen's life: the running workout's title has to go. */}
      <Stack.Screen options={{ title: 'Workout Saved', headerTitle: undefined }} />
      <HeaderActions actions={[{ label: 'Done', prominent: true, onPress: () => live.dismissFinished() }]} />
      <Page>
        <Section>
          <View style={styles.summary}>
            <AppText variant="title2">{f.title}</AppText>
            <Stats durationS={f.durationS} volumeKg={f.volumeKg} sets={f.sets} unit={snap.prefs.unit} />
            <PrList prs={f.prs} />
            {f.next ? <NextTargets plan={f.next} unit={snap.prefs.unit} /> : null}
          </View>
        </Section>
      </Page>
    </>
  );
}

/** The workout's name and time in the navigation bar; tapping them opens its menu. */
function LiveTitle({
  title,
  startedAt,
  items,
}: {
  title: string;
  startedAt: string;
  items: readonly MenuItem[];
}) {
  const now = useNow(true);
  const { colors } = useAppTheme();
  return (
    <Menu items={items} accessibilityLabel={`${title} options`} testID="workout-menu">
      <View style={styles.title}>
        <View style={styles.name}>
          <AppText variant="headline" numberOfLines={1} maxFontSizeMultiplier={1.2} style={styles.nameText}>
            {title}
          </AppText>
          <Icon name="open" size={11} color={colors.secondaryLabel} />
        </View>
        <AppText variant="caption" color="secondaryLabel" maxFontSizeMultiplier={1.2} style={styles.figures}>
          {clock((now - Date.parse(startedAt)) / 1000)}
        </AppText>
      </View>
    </Menu>
  );
}

function InSession({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const { colors } = useAppTheme();
  const router = useRouter();
  const close = useCloseLive();
  const insets = useSafeAreaInsets();
  const pageInset = usePageBottomInset();
  const keyboardRoom = useKeyboardRoom();
  const { prompt, element } = useTextPrompt();
  const now = useNow(true);
  const session = snap.session!;
  const { workout } = session;
  const unit = snap.prefs.unit;
  const [picker, setPicker] = useState<Picker>(null);
  const [, redraw] = useState(0);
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
  const finish = () => {
    flushEdits(edits);
    router.push('/finish');
  };
  const discard = async () => {
    const yes = await confirm({
      title: 'Discard this workout?',
      message: 'Its sets won’t be saved.',
      action: 'Discard',
      destructive: true,
    });
    if (yes) await live.discard();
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

  const menu: MenuItem[] = [
    {
      key: 'rename',
      title: 'Rename',
      icon: 'edit',
      onPress: async () => {
        const title = await prompt({ title: 'Rename Workout', initial: workout.title, action: 'Save' });
        if (title && live.getSnapshot().session) await live.rename({ title });
      },
    },
    {
      key: 'note',
      title: workout.notes ? 'Edit Note' : 'Add Note',
      icon: 'note',
      onPress: async () => {
        const notes = await prompt({
          title: 'Workout Note',
          initial: workout.notes ?? '',
          placeholder: 'Note',
          action: 'Save',
          allowBlank: true,
        });
        if (notes !== null && live.getSnapshot().session) await live.rename({ notes: notes || null });
      },
    },
    {
      key: 'discard',
      title: 'Discard Workout',
      icon: 'trash',
      destructive: true,
      section: 1,
      onPress: () => void discard(),
    },
  ];

  const swapping = picker?.mode === 'swap' ? picker.exerciseId : null;
  const floatBottom = insets.bottom + 8;

  return (
    <ScreenEdits.Provider value={edits}>
      <StayAwake />
      <Stack.Screen
        options={{
          title: workout.title,
          headerTitle: () => <LiveTitle title={workout.title} startedAt={workout.started_at} items={menu} />,
        }}
      />
      <HeaderActions placement="left" actions={[{ icon: 'minimize', label: 'Minimize', onPress: close }]} />
      <HeaderActions actions={[{ label: 'Finish', prominent: true, onPress: finish }]} />
      {element}
      <View style={[styles.screen, { backgroundColor: colors.groupedBackground }]}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={keyboardRoom}
          onScrollBeginDrag={closeOpenSwipe}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: pageInset + (snap.rest ? 96 : 24) }]}
        >
          {totals ? (
            <AppText variant="subheadline" color="secondaryLabel" style={styles.totals}>
              {`${totals.sets} ${totals.sets === 1 ? 'set' : 'sets'} · ${volumeLabel(totals.volume_kg, unit)}`}
            </AppText>
          ) : null}
          {isStale(session, now) ? (
            <Section footer="This workout has been open for over 4 hours.">
              <ListRow title="Finish Workout" tone="tint" onPress={finish} />
              <ListRow title="Discard Workout" tone="destructive" onPress={() => void discard()} />
            </Section>
          ) : null}

          {exercises.map((e) => {
            const info = live.infoFor(e.id);
            const sets = setsOf(session, e.id);
            const planned = e.substituted_for
              ? (snap.library.get(e.substituted_for)?.title ?? 'the planned exercise')
              : null;
            return (
              <ExerciseCard
                key={e.id}
                exercise={e}
                title={e.exercise_title}
                type={info.type}
                sets={sets}
                unit={unit}
                distanceUnit={snap.prefs.distance}
                previous={snap.previous}
                prsBySet={snap.prs.bySet}
                sessionPrs={snap.prs.byExercise.get(e.id) ?? []}
                pinnedNote={snap.library.get(e.exercise_id)?.pinned_note ?? null}
                superset={e.superset_group !== null ? (supersetName.get(e.superset_group) ?? null) : null}
                substitutedFor={planned}
                stopwatch={
                  snap.stopwatch && sets.some((s) => s.id === snap.stopwatch!.setId)
                    ? {
                        setId: snap.stopwatch.setId,
                        elapsedS: Math.max(0, (now - snap.stopwatch.startedAt) / 1000),
                      }
                    : null
                }
                restS={live.restSecondsFor(e.id) ?? snap.prefs.defaultRestSeconds}
                {...(efforts.has(e.id) ? { effort: efforts.get(e.id) } : {})}
                onEffort={(to) => {
                  efforts.set(e.id, to);
                  redraw((x) => x + 1);
                }}
                onSetChange={(id, patch) => void live.updateSet(id, patch)}
                onToggleSet={(id) => void live.toggleSet(id)}
                setMenu={(id) => {
                  const set = sets.find((s) => s.id === id)!;
                  return setItems(set, {
                    change: (patch) => void live.updateSet(id, patch),
                    copy: () => void live.copySet(id),
                    remove: () => void live.removeSet(id),
                  });
                }}
                onDeleteSet={(id) => void live.removeSet(id)}
                onStopwatch={(id) =>
                  void (snap.stopwatch?.setId === id ? live.stopStopwatch() : live.startStopwatch(id))
                }
                onAddSet={() => void live.addSet(e.id)}
                gym={snap.prefs.gym}
                equipment={info.equipment}
                menu={exerciseItems(e, exercises, {
                  ...(FIELDS[info.type].includes('weight')
                    ? { warmups: () => void live.addWarmups(e.id) }
                    : {}),
                  swap: {
                    run: () => setPicker({ mode: 'swap', exerciseId: e.id }),
                    disabled: sets.some((s) => s.completed_at !== null),
                  },
                  move: (by) => void live.moveExercise(e.id, by),
                  superset: () => void live.toggleSuperset(e.id),
                  remove: () => void live.removeExercise(e.id),
                })}
                onPinnedNote={(note) => void live.setPinnedNote(e.exercise_id, note)}
              />
            );
          })}
          <AppButton title="Add Exercise" kind="tinted" onPress={() => setPicker({ mode: 'add' })} />
        </ScrollView>

        <View style={[styles.float, { bottom: floatBottom }]} pointerEvents="box-none">
          {snap.error ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Hides this message"
              onPress={() => live.clearError()}
              style={[
                styles.undo,
                styles.error,
                { backgroundColor: colors.secondaryGroupedBackground, borderColor: colors.separator },
              ]}
            >
              <ErrorText>{`Not saved: ${snap.error}`}</ErrorText>
            </Pressable>
          ) : null}
          {snap.undo ? (
            <View
              style={[
                styles.undo,
                { backgroundColor: colors.secondaryGroupedBackground, borderColor: colors.separator },
              ]}
            >
              <AppText variant="subheadline" style={styles.undoText}>
                {snap.undo.label}
              </AppText>
              <Pressable
                accessibilityRole="button"
                onPress={() => void live.undo()}
                style={styles.undoButton}
              >
                <AppText variant="headline" color="tintText">
                  Undo
                </AppText>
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

        <ExercisePicker
          visible={picker !== null}
          title={picker?.mode === 'swap' ? 'Swap Exercise' : 'Add Exercise'}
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
      </View>
    </ScreenEdits.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 16 },
  totals: { textAlign: 'center', fontVariant: ['tabular-nums'] },
  summary: { padding: 16, gap: 12 },
  title: { alignItems: 'center', justifyContent: 'center', minHeight: 44, maxWidth: 190 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  nameText: { flexShrink: 1 },
  figures: { fontVariant: ['tabular-nums'] },
  float: { position: 'absolute', left: 16, right: 16, gap: 8 },
  undo: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingLeft: 16,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
  error: { paddingRight: 16, paddingVertical: 12 },
  undoText: { flex: 1 },
  undoButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
});
