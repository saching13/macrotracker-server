import { ListRow, Section, SliderRow } from '@macrotracker/native-ui';
import { plan } from '@macrotracker/shared';
import { Question } from './flow';

/** The shares of protein and fat, with sliders. `change` is for `plan.withSplit`. */
export function SplitQuestion({
  split,
  onChange,
}: {
  split: plan.Split;
  onChange: (change: Partial<plan.Split>) => void;
}) {
  return (
    <Question title="How should your calories be split?" detail="Carbs are what the other two leave.">
      <Section>
        <SliderRow
          testID="split-protein"
          title="Protein"
          value={split.protein}
          valueText={`${split.protein}%`}
          {...plan.PROTEIN_PCT}
          onChange={(protein) => onChange({ protein })}
        />
        <SliderRow
          testID="split-fat"
          title="Fat"
          value={split.fat}
          valueText={`${split.fat}%`}
          {...plan.FAT_PCT}
          onChange={(fat) => onChange({ fat })}
        />
        <ListRow title="Carbs" value={`${100 - split.protein - split.fat}%`} />
      </Section>
    </Question>
  );
}
