import { useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import { HEALTH } from '../../src/health/device';

/** A link to a screen inside Settings opens with Settings under it. */
export const unstable_settings = { anchor: 'settings' };

/** Settings and everything under it, as one sheet over the tabs. */
export default function SettingsLayout() {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      <Stack.Screen name="account" options={{ title: 'Account' }} />
      <Stack.Screen name="profile" options={{ title: 'Profile' }} />
      <Stack.Screen name="server" options={{ title: 'Server' }} />
      <Stack.Screen name="change-server" options={{ title: 'Change Server' }} />
      <Stack.Screen name="diary-hours" options={{ title: 'Diary Hours' }} />
      <Stack.Screen name="food-regions" options={{ title: 'Food Regions' }} />
      <Stack.Screen name="measurements-shown" options={{ title: 'Measurements Shown' }} />
      <Stack.Screen name="photo-poses" options={{ title: 'Photo Poses' }} />
      <Stack.Screen name="about" options={{ title: 'About and Licenses' }} />
      <Stack.Screen name="move-from-old-app" options={{ title: 'Move From the Old App' }} />
      <Stack.Screen name="import-history" options={{ title: 'Import History' }} />
      <Stack.Screen name="backups" options={{ title: 'Backups' }} />
      <Stack.Screen name="reminders" options={{ title: 'Reminders' }} />
      <Stack.Screen name="health" options={{ title: HEALTH }} />
    </Stack>
  );
}
