import { ListRow, Section } from '@macrotracker/native-ui';
import type { plan } from '@macrotracker/shared';
import { useEnergy } from '../ui/energy';
import { useWeightUnit } from '../ui/weight';

/** Under it, the expenditure hasn't really moved. */
const SMALL_KCAL = 10;

/** What the check-in is based on: the seven days before today. */
export function LastWeek({ preview }: { preview: plan.CheckInPreview }) {
  const energy = useEnergy();
  const weight = useWeightUnit();
  const { averageIntakeKcal, loggedDays, trendKg, trendChangeKg, weighIns } = preview;
  const { expenditureKcal, previousExpenditureKcal } = preview;

  const weighed = weighIns === 0 ? 'No weigh-ins' : weighIns === 1 ? '1 weigh-in' : `${weighIns} weigh-ins`;
  const moved = previousExpenditureKcal === null ? null : expenditureKcal - previousExpenditureKcal;
  const since =
    moved === null
      ? undefined
      : Math.abs(moved) < SMALL_KCAL
        ? 'About the same as at your last check-in'
        : `${moved > 0 ? 'Up' : 'Down'} ${energy.format(Math.abs(moved))} ${energy.unit} since your last check-in`;
  return (
    <Section title="Last 7 Days">
      {averageIntakeKcal === null ? (
        <ListRow title="Average Eaten" value="Nothing logged" />
      ) : (
        <ListRow
          title="Average Eaten"
          value={`${energy.format(averageIntakeKcal)} ${energy.unit}`}
          subtitle={`${loggedDays} of 7 days logged`}
        />
      )}
      <ListRow
        title="Weight Trend"
        value={weight.format(trendKg)}
        subtitle={
          trendChangeKg === null ? weighed : `${weight.change(trendChangeKg)} over 7 days · ${weighed}`
        }
      />
      <ListRow
        title="Expenditure"
        value={`${energy.format(expenditureKcal)} ${energy.unit}`}
        subtitle={since}
      />
    </Section>
  );
}
