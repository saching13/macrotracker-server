import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'progress' };

export default function ProgressTab() {
  return <TabStack root="progress" title="Progress" />;
}
