import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'exercises/index' };

export default function ExercisesTab() {
  return <TabStack root="exercises/index" title="Exercises" />;
}
