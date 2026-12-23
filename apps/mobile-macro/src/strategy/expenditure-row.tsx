import { ListRow } from '@macrotracker/native-ui';
import type { engine } from '@macrotracker/shared';
import { useEnergy } from '../ui/energy';
import { expenditureText } from './words';

export function ExpenditureRow({ estimate }: { estimate: engine.Estimate }) {
  return (
    <ListRow
      testID="expenditure"
      title="Expenditure"
      value={expenditureText(estimate, useEnergy())}
      subtitle={estimate.isDataDriven ? 'Based on your logging' : 'Still learning, partly a formula'}
    />
  );
}
