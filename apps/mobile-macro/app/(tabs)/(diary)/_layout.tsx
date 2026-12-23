import { largeTitle, useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'diary' };

export default function DiaryTab() {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="diary" options={{ title: 'Diary', ...largeTitle }} />
      <Stack.Screen name="diary-date" options={{ title: 'Choose a Date', presentation: 'modal' }} />
    </Stack>
  );
}
