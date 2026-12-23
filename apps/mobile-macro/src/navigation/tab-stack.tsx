import { largeTitle, useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';

/** One tab's own stack: its root with a large title, and the screens opened from it. */
export function TabStack({ root, title }: { root: string; title: string }) {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name={root} options={{ title, ...largeTitle }} />
    </Stack>
  );
}
