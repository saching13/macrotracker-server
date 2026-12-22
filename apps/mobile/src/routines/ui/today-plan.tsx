import {
  AppButton,
  AppText,
  Icon,
  ListRow,
  Menu,
  type MenuItem,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LocalWrite } from '../../sync/types';
import type { LiveSnapshot } from '../../workout/live';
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
 * sessions applied), worked out on the phone: start it (recording its slot),
 * or see when the next one is due. Its menu moves it to another day and opens
 * the schedule. Without a schedule, a way to plan one.
 */
export function TodayPlan({
  snap,
  today,
  save,
  onStart,
}: {
  snap: LiveSnapshot;
  today: string;
  /** Saves what `writes` returns; either failing is shown. */
  save: (writes: () => LocalWrite[]) => void;
  onStart: (s: ScheduledSession) => void;
}) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const plan = useMemo(
    () =>
      planToday({
        schedule: snap.schedule,
        moves: snap.scheduleMoves,
        moveStamps: snap.stamps.fit_schedule_moves,
        routines: snap.routines,
        workouts: snap.past.workouts,
        today,
      }),
    [snap.schedule, snap.scheduleMoves, snap.stamps, snap.routines, snap.past, today],
  );
  const openSchedule = () => router.push('/schedule');
  if (!plan || !snap.schedule) {
    return (
      <Section>
        <ListRow title="Plan a Schedule" onPress={openSchedule} />
      </Section>
    );
  }

  const title = (s: ScheduledSession) => slotTitle(s.routine_id, snap.routines);
  /** "today", "tomorrow", "Thu, Dec 3", mid-sentence. */
  const day = (d: string) => {
    const l = dayLabel(d, today);
    return l === 'Today' || l === 'Tomorrow' ? l.toLowerCase() : l;
  };
  const shown = plan.today ?? plan.next;
  const back = shown && putBackDay(shown, snap.schedule.mode, today);
  const items: MenuItem[] = [
    ...(shown
      ? [
          {
            key: 'move',
            title: plan.today ? 'Move to' : 'Move Next Session to',
            icon: 'calendar' as const,
            submenu: moveChoices(shown, today)
              .filter((d) => d !== back)
              .map((d) => ({
                key: d,
                title: dayLabel(d, today),
                onPress: () => save(() => moveWrites(shown, d, snap.scheduleMoves, today, randomUUID)),
              })),
          },
        ]
      : []),
    ...(shown && back
      ? [
          {
            key: 'back',
            title: `Put Back to ${dayLabel(back, today)}`,
            onPress: () => save(() => undoMoveWrites(shown, snap.scheduleMoves)),
          },
        ]
      : []),
    { key: 'schedule', title: 'Edit Schedule', icon: 'edit', section: 1, onPress: openSchedule },
  ];

  return (
    <Section>
      <View style={styles.card}>
        <View style={styles.head}>
          <View style={styles.text}>
            <AppText variant="subheadline" color="secondaryLabel">
              {plan.today ? 'Today' : plan.doneToday ? 'Done for Today' : 'Rest Day'}
            </AppText>
            {plan.today ? (
              <AppText variant="title2">{title(plan.today)}</AppText>
            ) : (
              <AppText>
                {plan.next
                  ? `Next: ${title(plan.next)}, ${day(plan.next.date)}`
                  : 'Nothing planned in the next 4 weeks.'}
              </AppText>
            )}
            {shown?.moved_from ? (
              <AppText variant="footnote" color="secondaryLabel">
                {`Moved from ${day(shown.moved_from)}`}
              </AppText>
            ) : null}
          </View>
          <Menu items={items} accessibilityLabel="Session options">
            <View style={styles.more}>
              <Icon name="more" color={colors.secondaryLabel} />
            </View>
          </Menu>
        </View>
        {plan.today ? <AppButton title="Start Workout" onPress={() => onStart(plan.today!)} /> : null}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 14 },
  head: { flexDirection: 'row', alignItems: 'flex-start' },
  text: { flex: 1, gap: 2 },
  more: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
