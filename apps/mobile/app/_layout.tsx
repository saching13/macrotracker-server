import { typography } from '@macrotracker/design-tokens';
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

/** Screens pushed over the tabs, with the stack's nav bar (and its back button). */
const PUSHED = [
  'workouts/[id]/index',
  'workouts/[id]/edit',
  'calendar',
  'routines/index',
  'routines/[id]',
  'exercises/index',
  'exercises/[id]',
  'statistics',
  'report',
  'schedule',
  'settings',
  'licenses',
  'gyms/index',
  'gyms/[id]',
  'measures/index',
  'measures/edit',
  'photos/add',
  'photos/[id]',
  'photos/compare',
] as const;

function Root() {
  const { ready, signedIn } = useSession();
  const fontsReady = useAppFonts();
  const { colors } = useTheme();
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
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.groupedBackground } }}
    >
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        {PUSHED.map((name) => (
          <Stack.Screen
            key={name}
            name={name}
            options={{
              headerShown: true,
              headerBackTitle: 'Back',
              headerShadowVisible: false,
              headerStyle: { backgroundColor: colors.groupedBackground },
              headerTintColor: colors.label,
              headerTitleStyle: { fontFamily: typography.headline.fontFamily },
            }}
          />
        ))}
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
                <Root />
              </MediaProvider>
            </PhotosProvider>
          </LiveWorkoutProvider>
        </SyncProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
