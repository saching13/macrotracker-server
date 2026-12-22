import { ErrorText, FieldRow, HeaderActions, Loading, Page, Section } from '@macrotracker/native-ui';
import { units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useUnsavedChanges } from '../navigation/unsaved';
import type { LiveSnapshot, LiveWorkout } from '../workout/live';
import { useLiveWorkout } from '../workout/provider';
import { goalText, parseGoal, settingsBase, settingsWriter } from './settings';

/** Settings › Goal Weight: a range in the user's unit; an empty end is open. */
export function GoalWeightScreen() {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap?.loaded) return <Loading />;
  return <Goal live={live} snap={snap} />;
}

function Goal({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const router = useRouter();
  const row = settingsBase(snap.settings);
  const unit = row.unit_weight;
  const stored = {
    min: goalText(row.goal_weight_min_kg, unit),
    max: goalText(row.goal_weight_max_kg, unit),
  };
  const [min, setMin] = useState(stored.min);
  const [max, setMax] = useState(stored.max);
  const [error, setError] = useState<string | null>(null);
  const leave = useUnsavedChanges(min !== stored.min || max !== stored.max);

  const save = async () => {
    setError(null);
    try {
      await settingsWriter(live)({
        goal_weight_min_kg: parseGoal(min, unit),
        goal_weight_max_kg: parseGoal(max, unit),
      });
      leave(() => router.back());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Page>
      <HeaderActions actions={[{ label: 'Save', prominent: true, onPress: () => void save() }]} />
      <Section footer={`In ${units.massLabel(unit)}. Leave a field empty for no limit on that end.`}>
        <FieldRow
          title="From"
          value={min}
          onChangeText={setMin}
          keyboardType="decimal-pad"
          placeholder="None"
        />
        <FieldRow
          title="To"
          value={max}
          onChangeText={setMax}
          keyboardType="decimal-pad"
          placeholder="None"
        />
      </Section>
      <ErrorText>{error}</ErrorText>
    </Page>
  );
}
