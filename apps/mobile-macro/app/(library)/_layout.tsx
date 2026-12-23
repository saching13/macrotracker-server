import { useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';

/** A link to one shared recipe opens with the library under it. */
export const unstable_settings = { anchor: 'library/index' };

/** The Shared Library and what opens from it, as one sheet. */
export default function LibraryLayout() {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="library/index" options={{ title: 'Shared Library' }} />
      <Stack.Screen name="library/[id]" options={{ title: 'Shared Recipe' }} />
      <Stack.Screen name="library/share" options={{ title: 'Share a Recipe' }} />
    </Stack>
  );
}
