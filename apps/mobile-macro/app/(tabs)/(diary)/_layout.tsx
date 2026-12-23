import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'diary' };

export default function DiaryTab() {
  return <TabStack root="diary" title="Diary" />;
}
