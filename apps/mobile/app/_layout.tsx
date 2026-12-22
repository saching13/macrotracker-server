import { NavigationTheme, useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAppFonts } from '../src/fonts';
import { SessionProvider, useSession } from '../src/session';
import { SyncProvider } from '../src/sync/provider';
import { useTheme } from '../src/theme';
import { MediaProvider } from '../src/media/provider';
import { PhotosProvider } from '../src/photos/provider';
import { LiveWorkoutProvider } from '../src/workout/provider';
import { Orb } from '../src/ui';

/** A link to a screen over the tabs opens with the tabs under it. */
export const unstable_settings = { anchor: '(tabs)' };

function Root() {
  const { ready, signedIn } = useSession();
  const fontsReady = useAppFonts();
  const { colors } = useTheme();
  const stack = useStackOptions();
  if (!ready || !fontsReady) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.groupedBackground,
        }}
      >
        <Orb />
      </View>
    );
  }
  return (
    <Stack screenOptions={{ ...stack, headerShown: false }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="(settings)" options={{ presentation: 'modal' }} />
        <Stack.Screen
          name="workout"
          options={{ headerShown: true, title: '', presentation: 'fullScreenModal' }}
        />
        <Stack.Screen
          name="finish"
          options={{ headerShown: true, title: 'Finish Workout', presentation: 'modal' }}
        />
        <Stack.Screen
          name="move-routine"
          options={{ headerShown: true, title: 'Move to Folder', presentation: 'modal' }}
        />
        <Stack.Screen
          name="workouts/[id]/edit"
          options={{ headerShown: true, title: 'Edit Workout', presentation: 'modal' }}
        />
        <Stack.Screen
          name="routines/[id]/edit"
          options={{ headerShown: true, title: 'Edit Routine', presentation: 'modal' }}
        />
        <Stack.Screen
          name="schedule"
          options={{ headerShown: true, title: 'Schedule', presentation: 'modal' }}
        />
        <Stack.Screen
          name="pick-exercise"
          options={{ headerShown: true, title: 'Add Exercise', presentation: 'modal' }}
        />
        <Stack.Screen
          name="exercises/[id]/edit"
          options={{ headerShown: true, title: 'Edit Exercise', presentation: 'modal' }}
        />
        <Stack.Screen
          name="measures/edit"
          options={{ headerShown: true, title: 'Measurements', presentation: 'modal' }}
        />
        <Stack.Screen
          name="photos/add"
          options={{ headerShown: true, title: 'Photo', presentation: 'modal' }}
        />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <SyncProvider>
          <LiveWorkoutProvider>
            <PhotosProvider>
              <MediaProvider>
                <StatusBar style="auto" />
                <NavigationTheme>
                  <Root />
                </NavigationTheme>
              </MediaProvider>
            </PhotosProvider>
          </LiveWorkoutProvider>
        </SyncProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
