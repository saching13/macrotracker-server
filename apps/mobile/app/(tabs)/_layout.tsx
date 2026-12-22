import { AppTabs, type TabSpec } from '@macrotracker/native-ui';
import { memo } from 'react';
import { ReopenWorkout } from '../../src/navigation/reopen-workout';
import { useLiveWorkout } from '../../src/workout/provider';
import { WorkoutAccessory } from '../../src/workout/ui/workout-accessory';

const TABS: readonly TabSpec[] = [
  {
    name: '(workout)',
    title: 'Workout',
    sf: { default: 'dumbbell', selected: 'dumbbell.fill' },
    md: 'fitness_center',
    testID: 'tab-workout',
  },
  {
    name: '(history)',
    title: 'History',
    sf: { default: 'clock', selected: 'clock.fill' },
    md: 'history',
    testID: 'tab-history',
  },
  {
    name: '(exercises)',
    title: 'Exercises',
    sf: { default: 'list.bullet', selected: 'list.bullet' },
    md: 'list',
    testID: 'tab-exercises',
  },
  {
    name: '(progress)',
    title: 'Progress',
    sf: { default: 'chart.bar', selected: 'chart.bar.fill' },
    md: 'bar_chart',
    testID: 'tab-progress',
  },
];

/** What's under a link to a screen over the tabs. */
export const unstable_settings = { anchor: '(workout)' };

// The session changes with every set logged; the tabs only care whether there is one.
const Tabs = memo(function Tabs({ workout }: { workout: boolean }) {
  return <AppTabs tabs={TABS} accessory={workout ? <WorkoutAccessory /> : undefined} />;
});

export default function TabsLayout() {
  const { snap } = useLiveWorkout();
  return (
    <>
      <ReopenWorkout />
      <Tabs workout={!!snap?.session} />
    </>
  );
}
