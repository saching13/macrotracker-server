import { useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';

/** A link to a screen inside Settings opens with Settings under it. */
export const unstable_settings = { anchor: 'settings' };

/** Settings and everything under it, as one sheet over the tabs. */
export default function SettingsLayout() {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      <Stack.Screen name="account" options={{ title: 'Account' }} />
      <Stack.Screen name="goal-weight" options={{ title: 'Goal Weight' }} />
      <Stack.Screen name="gyms/index" options={{ title: 'Gyms and Plates' }} />
      <Stack.Screen name="gyms/[id]" options={{ title: 'Gym' }} />
      <Stack.Screen name="licenses" options={{ title: 'Licenses' }} />
    </Stack>
  );
}
