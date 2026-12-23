import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'strategy' };

export default function StrategyTab() {
  return (
    <TabStack
      root="strategy"
      title="Strategy"
      screens={{ 'past-goals': 'Past Goals', 'partial-days': 'Partly Logged Days' }}
    />
  );
}
