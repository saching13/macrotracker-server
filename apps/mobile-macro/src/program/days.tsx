import { ErrorText, FieldRow, ListRow, Section, SliderRow, useAppTheme } from '@macrotracker/native-ui';
import { type engine, plan } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
import { Question } from '../plan/flow';
import { type Energy, useEnergy } from '../ui/energy';
import { formatNumber, MACROS, weekdayName, wholeNumber } from '../ui/format';
import { macrosOf } from '../plan/week-targets';
import { isBlank, type MacroKey, type ManualDay, readDay, startTexts, withText } from './draft';

const percent = (share: number) => `${formatNumber(share * 100)}%`;

/** The seven days with their targets, each opening on a tap. `missing` says why a day has none. */
export function DayList({
  title,
  detail,
  days,
  missing,
  onOpen,
}: {
  title: string;
  detail: string;
  days: readonly (engine.EngineTargets | null)[];
  missing: (index: number) => string;
  onOpen: (index: number) => void;
}) {
  const energy = useEnergy();
  return (
    <Question title={title} detail={detail}>
      <Section>
        {days.map((t, i) => {
          const m = t && macrosOf(t);
          return (
            <ListRow
              key={i}
              title={weekdayName(i + 1)}
              subtitle={
                m
                  ? MACROS.map((x) => `${wholeNumber(m[x.key])} g ${x.title.toLowerCase()}`).join(' · ')
                  : undefined
              }
              value={m ? `${energy.format(m.kcal)} ${energy.unit}` : missing(i)}
              onPress={() => onOpen(i)}
            />
          );
        })}
      </Section>
    </Question>
  );
}

export const manualMissing = (day: ManualDay): string => (isBlank(day) ? 'Not Set' : 'Not Finished');

/** One day of a collaborative program: how much of the week it gets, and how much of that is carbs. */
export function SharedDay({
  index,
  day,
  targets,
  onChange,
}: {
  index: number;
  /** Null until a day is changed. */
  day: engine.DayPlan | null;
  /** What the day gets with it. */
  targets: engine.EngineTargets | null;
  onChange: (change: Partial<Pick<engine.DayPlan, 'calorieShare' | 'carbShare'>>) => void;
}) {
  const energy = useEnergy();
  const calorieShare = day?.calorieShare ?? 1;
  const carbShare = day?.carbShare ?? (targets ? plan.carbShareOf(targets) : 0.5);
  const kcal = targets && `${energy.format(targets.kcal)} ${energy.unit}`;
  const carbs = percent(carbShare);
  const macros = targets && macrosOf(targets);
  return (
    <Question title={weekdayName(index + 1)}>
      <Section footer="The other days make up the difference, so the week’s total stays the same.">
        <SliderRow
          title="Calories"
          testID="day-calories"
          value={calorieShare}
          {...plan.DAY_SHARE}
          // The calories, since a share only means something next to the other days'.
          valueText={kcal ?? percent(calorieShare)}
          onChange={(v) => onChange({ calorieShare: v })}
        />
      </Section>
      <Section footer="Of the calories that aren’t protein. The rest is fat.">
        <SliderRow
          title="Carbs"
          testID="day-carbs"
          value={carbShare}
          {...plan.CARB_SHARE}
          valueText={carbs}
          onChange={(v) => onChange({ carbShare: v })}
        />
      </Section>
      {macros ? (
        <Section title="Targets">
          {MACROS.map((m) => (
            <ListRow key={m.key} title={m.title} value={`${wholeNumber(macros[m.key])} g`} />
          ))}
        </Section>
      ) : null}
    </Question>
  );
}

/** One day of a manual program, typed. `energy` is the unit the flow opened with. */
export function TypedDay({
  index,
  day,
  energy,
  showErrors,
  onChange,
  onEveryDay,
}: {
  index: number;
  day: ManualDay;
  energy: Energy;
  showErrors: boolean;
  onChange: (day: ManualDay) => void;
  onEveryDay: () => void;
}) {
  const { scheme } = useAppTheme();
  const start = startTexts(day, energy);
  const errors = showErrors ? readDay(day, energy).errors : {};
  const field = (key: MacroKey, title: string) => (
    <View key={key}>
      <FieldRow
        title={title}
        value={day.typed[key] ?? start[key]}
        onChangeText={(t) => onChange(withText(day, key, t, energy))}
        keyboardType="decimal-pad"
        keyboardAppearance={scheme}
        selectTextOnFocus
      />
      {errors[key] ? (
        <View style={styles.error}>
          <ErrorText>{errors[key]}</ErrorText>
        </View>
      ) : null}
    </View>
  );
  return (
    <Question title={weekdayName(index + 1)}>
      <Section>
        {field('kcal', `Calories (${energy.unit})`)}
        {MACROS.map((m) => field(m.key, `${m.title} (g)`))}
      </Section>
      <Section footer="Replaces what the other days have.">
        <ListRow title="Use for Every Day" tone="tint" onPress={onEveryDay} />
      </Section>
    </Question>
  );
}

const styles = StyleSheet.create({ error: { paddingBottom: 8 } });
