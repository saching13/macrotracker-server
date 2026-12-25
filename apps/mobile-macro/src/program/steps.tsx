import { ListRow, Section } from '@macrotracker/native-ui';
import { engine, plan } from '@macrotracker/shared';
import { type Option, OptionList } from '../plan/options';
import { SplitQuestion } from '../plan/split';
import { Question } from '../plan/flow';
import { CUSTOM_DETAIL, DIETS, FLOORS, PROTEINS, STYLES, TRAININGS } from '../plan/words';
import { useEnergy } from '../ui/energy';
import { wholeNumber, weekdayName } from '../ui/format';

/* The questions that are a choice from a list. The seven days are in days.tsx. */

export interface ChoiceStepProps {
  step: Exclude<plan.ProgramStep, 'days'>;
  choices: plan.ProgramChoices;
  onChange: (choices: plan.ProgramChoices) => void;
  /** The program it started from: what only it offers stays on offer. */
  from: plan.ProgramRow | null;
  sex: string | null;
  /** Null while there's no weight to go by. */
  trendKg: number | null;
}

export function ChoiceStep(p: ChoiceStepProps) {
  const { choices: c, onChange } = p;
  switch (p.step) {
    case 'style':
      return (
        <Question title="Who decides your targets?">
          <OptionList
            name="Program Style"
            options={STYLES}
            value={c.style}
            onChange={(style) => onChange({ ...c, style })}
          />
        </Question>
      );
    case 'diet':
      return <Diet {...p} />;
    case 'split':
      return (
        <SplitQuestion
          split={c.split!}
          onChange={(change) => onChange({ ...c, ...plan.withSplit({ split: c.split! }, change) })}
        />
      );
    case 'floor':
      return <Floor {...p} />;
    case 'training':
      return (
        <Question title="What training do you do?" detail="Training raises your protein a little.">
          <OptionList
            name="Training"
            options={TRAININGS}
            value={c.training}
            onChange={(training) => onChange({ ...c, training })}
          />
        </Question>
      );
    case 'extra-days':
      return <ExtraDays {...p} />;
    case 'protein':
      return <Protein {...p} />;
  }
}

function Diet({ choices: c, onChange }: ChoiceStepProps) {
  const coached = c.style === 'coached';
  const options: Option<engine.MacroStyle>[] = [...DIETS];
  if (coached) {
    options.push({
      value: 'custom',
      title: 'Custom',
      detail: c.split
        ? `${c.split.protein}% protein, ${100 - c.split.protein - c.split.fat}% carbs, ${c.split.fat}% fat`
        : CUSTOM_DETAIL,
    });
  }
  return (
    <Question
      title="How do you like to eat?"
      detail={
        coached
          ? undefined
          : plan.hasShapedDays(c)
            ? 'Choosing another diet resets the days you’ve changed.'
            : 'To set your own split, start a new coached program.'
      }
    >
      <OptionList
        name="Diet"
        options={options}
        // Only a coached program uses a custom split.
        value={c.diet === 'custom' && !coached ? 'balanced' : c.diet}
        onChange={(diet) => onChange(plan.withDiet(c, diet))}
      />
    </Question>
  );
}

function Floor({ choices: c, onChange, from, sex, trendKg }: ChoiceStepProps) {
  const energy = useEnergy();
  const kcal = (v: number) => `${energy.format(v)} ${energy.unit} a day`;
  const details: Record<engine.CalorieFloor, string> = {
    standard: kcal(engine.calorieFloorFor(sex)),
    low:
      trendKg === null
        ? 'Take care with this one'
        : `${kcal(engine.lowFloorKcal(trendKg))}. Take care with this one.`,
    none: 'Your targets follow your goal, however low',
  };
  const had = plan.choicesOf(from).floor === 'none';
  return (
    <Question title="How low can your calories go?" detail="Your targets never go under this.">
      <OptionList
        name="Calorie Floor"
        options={FLOORS.filter((f) => f.value !== 'none' || had).map((f) => ({
          ...f,
          detail: details[f.value],
        }))}
        value={c.floor}
        onChange={(floor) => onChange({ ...c, floor })}
      />
    </Question>
  );
}

function Protein({ choices: c, onChange, trendKg }: ChoiceStepProps) {
  // A custom split sets the protein itself, so grams here would be wrong.
  const custom = c.diet === 'custom' && c.style === 'coached';
  return (
    <Question
      title="How much protein do you want?"
      detail={
        custom ? 'Your custom split sets your protein. This is used when you choose another diet.' : undefined
      }
    >
      <OptionList
        name="Protein"
        options={PROTEINS.map((o) => ({
          ...o,
          detail:
            custom || trendKg === null
              ? undefined
              : `About ${wholeNumber(plan.dailyProteinG(o.value, c.training, trendKg))} g a day`,
        }))}
        value={c.protein}
        onChange={(protein) => onChange({ ...c, protein })}
      />
    </Question>
  );
}

const SPREAD: readonly Option<'even' | 'more'>[] = [
  { value: 'even', title: 'Spread Evenly', detail: 'Every day gets the same calories' },
  {
    value: 'more',
    title: 'More on Some Days',
    detail: 'A little more on the days you choose, less on the others',
  },
];

function ExtraDays({ choices: c, onChange }: ChoiceStepProps) {
  const days = c.extraDays;
  const toggle = (i: number) =>
    onChange({
      ...c,
      extraDays: days!.includes(i) ? days!.filter((d) => d !== i) : [...days!, i].sort((a, b) => a - b),
    });
  return (
    <Question title="Do some days need more?">
      <OptionList
        name="Calories Over the Week"
        options={SPREAD}
        value={days === null ? 'even' : 'more'}
        onChange={(v) => onChange({ ...c, extraDays: v === 'even' ? null : [] })}
      />
      {days === null ? null : (
        <Section title="Days With More" footer="The week’s total stays the same.">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <ListRow
              key={i}
              title={weekdayName(i + 1)}
              selected={days.includes(i)}
              onPress={() => toggle(i)}
            />
          ))}
        </Section>
      )}
    </Question>
  );
}
