import { AppTabs, type TabSpec } from '@macrotracker/native-ui';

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

export default function TabsLayout() {
  return <AppTabs tabs={TABS} />;
}
