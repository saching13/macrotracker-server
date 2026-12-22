import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'history' };

export default function HistoryTab() {
  return <TabStack root="history" title="History" />;
}
