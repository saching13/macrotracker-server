import type { TabSpec } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { useDiaryDate } from '../log/diary-date';
import { routes } from './routes';

/**
 * The search button beside the tabs. It isn't a tab to go to: it opens Log
 * Food over the current one, for the day the Diary shows (today, from any
 * other tab), and closing that returns here. How this was found out:
 * docs/superpowers/notes/macro-app-trial.md.
 */
export function useLogTab(): TabSpec {
  const router = useRouter();
  const { logParams } = useDiaryDate();
  const params = useRef(logParams);
  useEffect(() => {
    params.current = logParams;
  }, [logParams]);
  // The same object for good, so changing the day doesn't redraw the tab bar.
  return useMemo(
    () => ({
      name: 'log',
      title: 'Log Food',
      sf: { default: 'magnifyingglass', selected: 'magnifyingglass' },
      md: 'search',
      testID: 'tab-log',
      role: 'search',
      // `navigate`, not `push`: a double tap opens one.
      onPress: () => router.navigate(routes.logFood(params.current())),
    }),
    [router],
  );
}
