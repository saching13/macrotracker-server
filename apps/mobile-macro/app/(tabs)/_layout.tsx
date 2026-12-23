import { AppTabs, type TabSpec } from '@macrotracker/native-ui';
import { useSegments } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { useDiaryDate } from '../../src/log/diary-date';
import { useLogTab } from '../../src/navigation/log-tab';
import { SetupGate } from '../../src/setup/setup-gate';

const TABS: readonly TabSpec[] = [
  {
    name: '(dashboard)',
    title: 'Dashboard',
    sf: { default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' },
    md: 'dashboard',
    testID: 'tab-dashboard',
  },
  {
    name: '(diary)',
    title: 'Diary',
    sf: { default: 'book', selected: 'book.fill' },
    md: 'menu_book',
    testID: 'tab-diary',
  },
  {
    name: '(strategy)',
    title: 'Strategy',
    sf: { default: 'target', selected: 'target' },
    md: 'target',
    testID: 'tab-strategy',
  },
  {
    name: '(body)',
    title: 'Body',
    sf: { default: 'figure', selected: 'figure' },
    md: 'accessibility_new',
    testID: 'tab-body',
  },
];

/** What's under a link to a screen over the tabs. */
export const unstable_settings = { anchor: '(dashboard)' };

export default function TabsLayout() {
  const log = useLogTab();
  const tabs = useMemo(() => [...TABS, log], [log]);

  // Leaving the Diary for another tab returns it to today. A screen opened
  // over the tabs (Log Food, Settings) isn't leaving it: then there's no tab here.
  const { goToToday } = useDiaryDate();
  const [root, tab] = useSegments() as string[];
  const elsewhere = root === '(tabs)' && tab !== undefined && tab !== '(diary)';
  useEffect(() => {
    if (elsewhere) goToToday();
  }, [elsewhere, goToToday]);

  return (
    <>
      <AppTabs tabs={tabs} />
      <SetupGate />
    </>
  );
}
