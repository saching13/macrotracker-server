import { ErrorText, Section, SwitchRow } from '@macrotracker/native-ui';
import { useState } from 'react';
import { View } from 'react-native';
import { useActions } from '../data/provider';
import type { PartialDay } from '../data/types';
import { useAnnounce } from '../ui/announce';
import { useEnergy } from '../ui/energy';
import { dateLabel } from '../ui/format';

/** The days that look partly logged, each with a switch to leave it out. Saved at once. */
export function PartlyLogged({
  days,
  today,
  expenditureKcal,
  disabled,
}: {
  days: readonly PartialDay[];
  today: string;
  /** Without the days left out. */
  expenditureKcal: number;
  /** It's being accepted: the switches do nothing. */
  disabled: boolean;
}) {
  const { setPartialDay } = useActions();
  const energy = useEnergy();
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  useAnnounce(error);
  // The new figure is above the switch, where a screen reader isn't.
  useAnnounce(changed ? `Expenditure: ${energy.format(expenditureKcal)} ${energy.unit}` : null);
  // A day switched here stays, though it may not look partly logged once it counts again.
  const [switched, setSwitched] = useState<readonly PartialDay[]>([]);
  const shown = [
    ...days,
    ...switched.filter((s) => !days.some((d) => d.date === s.date)).map((s) => ({ ...s, marked: false })),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));
  if (shown.length === 0) return null;

  const change = async (day: PartialDay, out: boolean) => {
    if (disabled) return;
    setError(null);
    setSwitched((all) => [...all.filter((d) => d.date !== day.date), day]);
    try {
      await setPartialDay(day.date, out);
      setChanged(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <View style={{ gap: 7 }}>
      <Section
        title="Partly Logged Days"
        footer="A day with only some of its food logged makes your expenditure look too low. Your new targets change as soon as you leave one out."
      >
        {shown.map((d) => (
          <SwitchRow
            key={d.date}
            title={`Leave Out ${dateLabel(d.date, today)}`}
            subtitle={`${energy.format(d.kcal)} ${energy.unit} logged`}
            value={d.marked}
            onChange={(out) => void change(d, out)}
          />
        ))}
      </Section>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
