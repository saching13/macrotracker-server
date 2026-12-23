import { Redirect } from 'expo-router';

/** The search button's route. Tapping the button never comes here (src/navigation/log-tab.ts); a link can. */
export default function Log() {
  return <Redirect href="/diary" />;
}
