import { AppText, Icon, ListRow, Loading, Page, Section, useAppTheme } from '@macrotracker/native-ui';
import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLiveWorkout } from '../../workout/provider';
import { calendarMonth, monthOf, shiftMonth } from '../calendar';
import { useDeleteWorkout } from '../delete';
import { dayLabel, monthLabel } from '../feed';
import { MAX_TEXT_SCALE, MonthGrid } from './month-grid';
import { useHistory } from './use-history';
import { WorkoutRow } from './workout-row';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Trained days by month, shaded by how much was done, with the streaks; a day lists its workouts. */
export function CalendarScreen() {
  const { snap } = useLiveWorkout();
  const data = useHistory(snap);
  const router = useRouter();
  const remove = useDeleteWorkout();
  const [month, setMonth] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const shown = month ?? (data ? monthOf(data.today) : null);
  const history = snap?.history;
  const cal = useMemo(
    () =>
      data && shown && history ? calendarMonth(history, data.ctx, shown, data.weekStart, data.today) : null,
    [data, shown, history],
  );
  const title = <Stack.Screen options={{ title: 'Calendar' }} />;
  if (!snap?.loaded || !data || !cal || !shown) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }

  const cards = selected ? data.cards.filter((c) => c.local_date === selected) : [];
  const go = (n: number) => {
    setMonth(shiftMonth(shown, n));
    setSelected(null);
  };

  return (
    <>
      {title}
      <Page>
        <Section>
          <View style={styles.calendar}>
            <View style={styles.month}>
              <Arrow label="Previous month" back onPress={() => go(-1)} />
              <AppText
                variant="headline"
                accessibilityRole="header"
                maxFontSizeMultiplier={MAX_TEXT_SCALE}
                style={styles.name}
              >
                {monthLabel(shown)}
              </AppText>
              <Arrow label="Next month" onPress={() => go(1)} />
            </View>
            <MonthGrid
              cal={cal}
              weekStart={data.weekStart}
              selected={selected}
              onSelect={(d) => setSelected(d === selected ? null : d)}
            />
          </View>
        </Section>
        {selected ? (
          <Section title={dayLabel(selected, data.today)}>
            {cards.length === 0 ? <ListRow title="No workout this day." /> : null}
            {cards.map((c) => (
              <WorkoutRow
                key={c.id}
                card={c}
                unit={snap.prefs.unit}
                today={data.today}
                onPress={() => router.push({ pathname: '/workouts/[id]', params: { id: c.id } })}
                onDelete={() => remove(c.id)}
              />
            ))}
          </Section>
        ) : null}
        <Section>
          <ListRow title="Days Trained" value={count(cal.trainedDays, 'day')} />
          <ListRow title="Streak" value={count(cal.streakWeeks, 'week')} />
          <ListRow title="Longest Streak" value={count(cal.longestStreakWeeks, 'week')} />
        </Section>
      </Page>
    </>
  );
}

function Arrow({ label, back = false, onPress }: { label: string; back?: boolean; onPress: () => void }) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, back ? styles.back : null, { opacity: pressed ? 0.5 : 1 }]}
    >
      <Icon name="chevron" size={18} color={colors.tint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  calendar: { padding: 8 },
  month: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  name: { flex: 1, textAlign: 'center' },
  arrow: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  back: { transform: [{ rotate: '180deg' }] },
});
