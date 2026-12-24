import { AppText, RowContent, Section } from '@macrotracker/native-ui';
import { engine } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
import { WeekTargets } from '../plan/week-targets';
import { type Energy, useEnergy } from '../ui/energy';
import { MACROS, weekdayName, wholeNumber } from '../ui/format';
import { type DayChange, sameNumber } from './changes';

/** The week a check-in gives, then what it changes day by day. */
export function NewTargets({
  changes,
  today,
  manual,
}: {
  changes: readonly DayChange[];
  today: string;
  /** The program's numbers were typed in, so a check-in leaves them. */
  manual: boolean;
}) {
  const energy = useEnergy();
  return (
    <Section
      title="New Targets"
      footer={
        manual
          ? 'You entered this program’s numbers yourself. Check-ins don’t change them; edit the program to do that.'
          : undefined
      }
    >
      <WeekTargets days={changes.map((c) => c.after)} today={engine.weekdayOf(engine.toDay(today)) - 1} />
      {changes.every((c) => c.same) ? (
        <AppText style={styles.same}>Your targets stay the same</AppText>
      ) : (
        changes.map((c) => <ChangeRow key={c.weekday} change={c} energy={energy} />)
      )}
    </Section>
  );
}

/** "Monday, 2,100 → 2,050 kcal", and the macros that change. One element, said in words. */
function ChangeRow({
  change: { weekday, before, after, same },
  energy,
}: {
  change: DayChange;
  energy: Energy;
}) {
  const day = weekdayName(weekday);
  const kcal = energy.format(after.kcal);
  const fromKcal = before && !sameNumber(before.kcal, after.kcal) ? energy.format(before.kcal) : null;
  const macros = before
    ? MACROS.filter(({ key }) => !sameNumber(before[key], after[key])).map(({ key, title }) => ({
        title,
        from: wholeNumber(before[key]),
        to: wholeNumber(after[key]),
      }))
    : [];
  const note = same ? 'No change' : before ? null : 'No target before';
  const said = [
    `${fromKcal === null ? '' : `${fromKcal} to `}${kcal} ${energy.unit}`,
    note?.toLowerCase(),
    ...macros.map((m) => `${m.title.toLowerCase()} ${m.from} to ${m.to} grams`),
  ].filter(Boolean);
  return (
    <View accessible accessibilityLabel={`${day}: ${said.join(', ')}`}>
      <RowContent
        testID={`change-${weekday}`}
        title={day}
        subtitle={note ?? (macros.map((m) => `${m.title} ${m.from} → ${m.to} g`).join('\n') || undefined)}
        value={`${fromKcal === null ? '' : `${fromKcal} → `}${kcal} ${energy.unit}`}
      />
    </View>
  );
}

const styles = StyleSheet.create({ same: { paddingHorizontal: 16, paddingVertical: 12 } });
