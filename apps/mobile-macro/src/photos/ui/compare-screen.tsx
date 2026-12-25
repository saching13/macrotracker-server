import { Page } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import { useCompared } from '../../navigation/routes';

/** Two photos side by side. Not built yet. */
export function CompareScreen() {
  useCompared();
  return (
    <>
      {/* Dragging the slider right would go back; a swipe from the edge still does. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: false }} />
      <Page>{null}</Page>
    </>
  );
}
