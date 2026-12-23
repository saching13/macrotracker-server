import { largeTitle, useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';

/** One tab's own stack: its root with a large title, and the screens opened from it. */
export function TabStack({
  root,
  title,
  screens = {},
}: {
  root: string;
  title: string;
  /** The titles of what's pushed, by route. */
  screens?: Record<string, string>;
}) {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name={root} options={{ title, ...largeTitle }} />
      {Object.entries(screens).map(([name, pushed]) => (
        <Stack.Screen key={name} name={name} options={{ title: pushed }} />
      ))}
    </Stack>
  );
}
