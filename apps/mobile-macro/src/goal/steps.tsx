import { AppText, ListRow, RowContent, Section, SliderRow, Wheels } from '@macrotracker/native-ui';
import { engine, plan } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
import { Question } from '../plan/flow';
import { OptionList } from '../plan/options';
import { useAnnounce } from '../ui/announce';
import { useEnergy } from '../ui/energy';
import { decimalSeparator, formatNumber, fullDate } from '../ui/format';
import { useWeightUnit } from '../ui/weight';
import { fromTenths, toTenths, WHOLE } from './target';

/* The goal flow's questions. The answers, and what's saved, are goal-flow-screen.tsx's. */

/** What the numbers are worked out from. */
export interface Now {
  trendKg: number;
  expenditureKcal: number;
  today: string;
}

const TYPES = [
  { value: 'lose', title: 'Lose Weight' },
  { value: 'maintain', title: 'Maintain Weight' },
  { value: 'gain', title: 'Gain Weight' },
] as const;

export function TypeStep({
  type,
  onChange,
}: {
  type: plan.GoalType | null;
  onChange: (type: plan.GoalType) => void;
}) {
  return (
    <Question title="What’s your goal?">
      <OptionList name="Goal" options={TYPES} value={type} onChange={onChange} />
    </Question>
  );
}

/** The type of a goal that's being edited stays. */
const OTHER_TYPES: Record<plan.GoalType, string> = {
  lose: 'To maintain or gain weight, set a new goal instead.',
  maintain: 'To lose or gain weight, set a new goal instead.',
  gain: 'To lose or maintain weight, set a new goal instead.',
};

export function TargetStep({
  type,
  targetKg,
  error,
  editing,
  now,
  onChange,
}: {
  type: plan.GoalType;
  targetKg: number;
  /** Why this target won't do. */
  error: string | null;
  editing: boolean;
  now: Now;
  onChange: (kg: number) => void;
}) {
  const w = useWeightUnit();
  useAnnounce(error);
  const tenths = toTenths(targetKg, w.unit);
  const whole = Math.floor(tenths / 10);
  const tenth = tenths % 10;
  // A target from another app can be beyond the limits; the wheel still has it.
  const min = Math.min(WHOLE[w.unit].min, whole);
  const max = Math.max(WHOLE[w.unit].max, whole);
  const turn = (to: number) => onChange(fromTenths(to, w.unit));
  const trend = `Your trend weight is ${w.format(now.trendKg)}.`;
  return (
    <Question
      title={
        type === 'maintain' ? 'What weight do you want to stay at?' : 'What weight do you want to reach?'
      }
      detail={editing ? `${trend} ${OTHER_TYPES[type]}` : trend}
    >
      <View style={styles.group}>
        <Section>
          <Wheels
            columns={[
              {
                key: 'whole',
                label: w.unit === 'lb' ? 'Pounds' : 'Kilograms',
                items: Array.from({ length: max - min + 1 }, (_, i) => ({
                  value: String(min + i),
                  label: String(min + i),
                })),
                value: String(whole),
                onChange: (v) => turn(Number(v) * 10 + tenth),
              },
              {
                key: 'tenths',
                label: 'Tenths',
                items: Array.from({ length: 10 }, (_, i) => ({
                  value: String(i),
                  label: `${decimalSeparator}${i}`,
                })),
                value: String(tenth),
                onChange: (v) => turn(whole * 10 + Number(v)),
              },
            ]}
          />
        </Section>
        {error ? (
          <AppText accessibilityRole="alert" style={styles.note}>
            {error}
          </AppText>
        ) : null}
      </View>
      {type === 'maintain' ? <MaintainCalories now={now} /> : null}
    </Question>
  );
}

/** The calories maintaining moves between: from losing slowly to gaining slowly. */
function MaintainCalories({ now }: { now: Now }) {
  const energy = useEnergy();
  // To the nearest 50 kcal: it's a rough range.
  const toward = (targetKg: number) =>
    energy.format(
      Math.round(plan.goalForecast({ type: 'maintain', targetKg, rateKg: 0 }, now).dailyKcal / 50) * 50,
    );
  return (
    <Section footer="Your calories don’t stay at one number. When your trend weight leaves a small range around this weight, they go a little down or up until it’s back.">
      <ListRow
        title="Calories a Day"
        value={`${toward(now.trendKg / 2)} – ${toward(now.trendKg * 2)} ${energy.unit}`}
      />
    </Section>
  );
}

/** "0.625% of body weight". */
const shareText = (pace: number) => `${formatNumber(pace * 100, 3)}% of body weight`;

function verdictText(type: 'lose' | 'gain', pace: number): string {
  switch (plan.paceVerdict(type, pace)) {
    case 'slow':
      return 'Slower than most people choose. That’s fine.';
    case 'fast':
      return type === 'lose'
        ? 'Faster than recommended: harder to keep up, and more likely to cost muscle'
        : 'Faster than recommended: harder to keep up, with more fat gain';
    default:
      return 'In the recommended range';
  }
}

export function PaceStep({
  type,
  pace,
  moved,
  trendKg,
  onChange,
}: {
  type: 'lose' | 'gain';
  /** A week, as a share of body weight. */
  pace: number;
  /** Whether it was chosen here. */
  moved: boolean;
  trendKg: number;
  onChange: (pace: number) => void;
}) {
  const w = useWeightUnit();
  const verdict = verdictText(type, pace);
  useAnnounce(moved ? verdict : null);
  return (
    <Question title={`How fast do you want to ${type} weight?`}>
      <Section>
        <SliderRow
          title="Pace"
          value={pace}
          valueText={w.perWeek(pace * trendKg)}
          min={plan.PACE_STEP}
          max={plan.PACE[type].limit}
          step={plan.PACE_STEP}
          onChange={onChange}
          testID="pace"
        />
        <RowContent title={shareText(pace)} subtitle={verdict} />
      </Section>
    </Question>
  );
}

const DIRECTIONS: Record<number, string> = {
  [-1]: 'Lose slowly',
  0: 'Stay where you are',
  1: 'Gain slowly',
};

export function SummaryStep({ choice, now }: { choice: plan.GoalChoice; now: Now }) {
  const w = useWeightUnit();
  const energy = useEnergy();
  const { type, targetKg, rateKg } = choice;
  if (type === 'maintain' && targetKg === null) {
    return (
      <Question title="Your goal">
        <Section footer={`Your trend weight is ${w.format(now.trendKg)}.`}>
          <ListRow title="Weight" value="No Target" />
          <ListRow title="At First" value={DIRECTIONS[0]} />
        </Section>
      </Question>
    );
  }
  if (type === 'maintain' && targetKg !== null) {
    const { low, high } = engine.maintenanceRange(targetKg);
    return (
      <Question title="Your goal">
        <Section footer={`Your trend weight is ${w.format(now.trendKg)}.`}>
          <ListRow title="Weight" value={w.format(targetKg)} />
          <ListRow title="Range" value={`${w.number(low)} – ${w.format(high)}`} />
          <ListRow title="At First" value={DIRECTIONS[engine.maintenanceDirection(now.trendKg, targetKg)]} />
        </Section>
      </Question>
    );
  }
  const { finish, dailyKcal } = plan.goalForecast(choice, now);
  return (
    <Question title="Your goal">
      <Section footer="The estimates change as you log food and weight.">
        {targetKg === null ? null : <ListRow title="Target" value={w.format(targetKg)} />}
        <ListRow title="Rate" value={w.perWeek(rateKg)} subtitle={shareText(rateKg / now.trendKg)} />
        {finish ? <ListRow title="Estimated Finish" value={fullDate(finish)} /> : null}
        <ListRow title="Starting Calories" value={`${energy.format(dailyKcal)} ${energy.unit} a day`} />
      </Section>
    </Question>
  );
}

export function DoneStep({ hasProgram }: { hasProgram: boolean }) {
  return (
    <Question
      title="Your goal is set"
      detail={
        hasProgram
          ? 'Your program follows it now. You can keep that program or set a new one.'
          : 'Next, set a program. It turns your goal into daily targets.'
      }
    >
      {null}
    </Question>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  note: { paddingHorizontal: 16 },
});
