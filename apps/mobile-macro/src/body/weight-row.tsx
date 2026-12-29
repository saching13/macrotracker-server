import type { plan } from '@macrotracker/shared';
import { dateLabel } from '../ui/format';
import { HEALTH } from '../health/device';
import type { WeightUnit } from '../ui/weight';
import { EntryRow } from './entry-row';
import { fromHealth } from './weights';

/** A weigh-in. */
export const WeightRowView = ({
  row,
  today,
  w,
  onDelete,
}: {
  row: plan.WeightRow;
  today: string;
  w: WeightUnit;
  /** Whether it's gone. */
  onDelete: (row: plan.WeightRow) => Promise<boolean>;
}) => (
  <EntryRow
    day={dateLabel(row.local_date, today)}
    value={w.format(row.weight_kg)}
    source={fromHealth(row) ? `From ${HEALTH}` : undefined}
    noun="Weigh-In"
    testID={`weight-${row.id}-content`}
    onDelete={() => onDelete(row)}
  />
);
