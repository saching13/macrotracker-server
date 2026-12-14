import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAppFonts } from '../src/fonts';
import { SessionProvider, useSession } from '../src/session';
import { SyncProvider } from '../src/sync/provider';
import { useTheme } from '../src/theme';
import { LiveWorkoutProvider } from '../src/workout/provider';
import { Orb } from '../src/ui';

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
            <StatusBar style="auto" />
            <Root />
          </LiveWorkoutProvider>
        </SyncProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
