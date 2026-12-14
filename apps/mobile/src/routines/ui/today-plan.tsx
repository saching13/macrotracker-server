import { layout, space, typography } from '@macrotracker/design-tokens';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { Body, Button, Card } from '../../ui';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { ActionSheet, type SheetAction } from '../../workout/ui/sheet';
import {
  type ScheduledSession,
  dayLabel,
  moveChoices,
  moveWrites,
  planToday,
  putBackDay,
  slotTitle,
  undoMoveWrites,
} from '../planned';

/**
 * Today's planned session from the schedule (weekly or rotation, moved
 * sessions applied), worked out on the phone: Start it (recording its
 * slot), move it to another day, or, on a rest day, see when the next one is
 * due. Without a schedule, a way to plan one.
 */
export function TodayPlan({
  live,
  snap,
  today,
  onStarted,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  today: string;
  onStarted: () => void;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const [moving, setMoving] = useState<ScheduledSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plan = useMemo(
    () =>
      planToday({
        schedule: snap.schedule,
        moves: snap.scheduleMoves,
        moveStamps: snap.stamps.fit_schedule_moves,
        routines: snap.routines,
        workouts: snap.session ? [...snap.past.workouts, snap.session.workout] : snap.past.workouts,
        today,
      }),
    [snap.schedule, snap.scheduleMoves, snap.stamps, snap.routines, snap.past, snap.session, today],
  );

  if (!plan) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/schedule')}
        style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={[typography.body, { color: colors.kcal, fontWeight: '600' }]}>
          Plan a weekly schedule or rotation
        </Text>
      </Pressable>
    );
  }

  const save = (writes: Parameters<LiveWorkout['save']>[0]) => {
    setError(null);
    live.save(writes).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const move = (s: ScheduledSession, to: string) => {
    try {
      save(moveWrites(s, to, snap.scheduleMoves, today, randomUUID));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const title = (s: ScheduledSession) => slotTitle(s.routine_id, snap.routines);
  /** "today", "tomorrow", "Thu, Dec 3", mid-sentence. */
  const day = (d: string) => {
    const l = dayLabel(d, today);
    return l === 'Today' || l === 'Tomorrow' ? l.toLowerCase() : l;
  };
  const movedNote = (s: ScheduledSession) => (s.moved_from ? `Moved from ${day(s.moved_from)}` : null);
  const back = moving && snap.schedule ? putBackDay(moving, snap.schedule.mode, today) : null;
  const actions: SheetAction[] = moving
    ? [
        ...moveChoices(moving, today)
          .filter((d) => d !== back)
          .map((d) => ({ key: d, label: dayLabel(d, today), onPress: () => move(moving, d) })),
        ...(back
          ? [
              {
                key: 'back',
                label: `Put back where planned (${day(back)})`,
                onPress: () => save(undoMoveWrites(moving, snap.scheduleMoves)),
              },
            ]
          : []),
      ]
    : [];
  const start = (s: ScheduledSession) => {
    setError(null);
    live
      .startRoutine(s.routine_id, { slot: s.slot })
      .then((started) => {
        if (started) onStarted();
        else setError(live.getSnapshot().error ?? 'Couldn’t start the workout.');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  const s = plan.today;
  const n = plan.next;
  return (
    <>
      <Card>
        <View style={{ padding: space.l, gap: space.s }}>
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
            {s ? 'TODAY’S SESSION' : plan.doneToday ? 'DONE FOR TODAY' : 'REST DAY'}
          </Text>
          {s ? (
            <>
              <Text style={[typography.title, { color: colors.label }]}>{title(s)}</Text>
              {movedNote(s) ? <Body secondary>{movedNote(s)}</Body> : null}
              <View style={styles.buttons}>
                <View style={{ flex: 1 }}>
                  <Button title={`Start ${title(s)}`} disabled={!!snap.session} onPress={() => start(s)} />
                </View>
                <Button title="Move" tone="tonal" onPress={() => setMoving(s)} />
              </View>
            </>
          ) : n ? (
            <>
              <Body>
                Next: {title(n)}, {day(n.date)}
              </Body>
              {movedNote(n) ? <Body secondary>{movedNote(n)}</Body> : null}
              <View style={styles.buttons}>
                <Button title="Move next session" tone="tonal" onPress={() => setMoving(n)} />
              </View>
            </>
          ) : (
            <Body secondary>Nothing planned in the next 4 weeks.</Body>
          )}
          {error ? <Text style={[typography.footnote, { color: colors.danger }]}>{error}</Text> : null}
        </View>
      </Card>
      <ActionSheet
        visible={moving !== null}
        onClose={() => setMoving(null)}
        title={moving ? `Move ${title(moving)} to…` : ''}
        actions={actions}
      />
    </>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: space.m, marginTop: space.s },
  link: { minHeight: layout.minTouch, justifyContent: 'center', marginHorizontal: space.l },
});
