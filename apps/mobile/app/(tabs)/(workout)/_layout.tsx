import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'index' };

export default function WorkoutTab() {
  return <TabStack root="index" title="Workout" />;
}
