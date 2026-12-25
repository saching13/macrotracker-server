import { NavigationTheme, useAppTheme, useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MacroDataProvider } from '../src/data/provider';
import { HealthKeeper } from '../src/health/health-keeper';
import { LogBasketProvider } from '../src/log/basket';
import { DiaryDateProvider } from '../src/log/diary-date';
import { deleteOldCopies } from '../src/move/old-files';
import { Orb } from '../src/orb';
import { PhotosProvider } from '../src/photos/provider';
import { RemindersKeeper } from '../src/reminders/reminders-keeper';
import { SessionProvider, useSession } from '../src/session';
import { SyncProvider } from '../src/sync/provider';
import { WidgetKeeper } from '../src/widget/widget-keeper';

/** A link to a screen over the tabs opens with the tabs under it. */
export const unstable_settings = { anchor: '(tabs)' };

const sheet = (title: string) => ({ headerShown: true, title, presentation: 'modal' }) as const;

function Root() {
  const { ready, signedIn } = useSession();
  const { colors } = useAppTheme();
  const stack = useStackOptions();
  if (!ready) {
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
          name="log-food"
          options={{ headerShown: true, title: 'Log Food', presentation: 'fullScreenModal' }}
        />
        <Stack.Screen name="amount" options={sheet('Amount')} />
        <Stack.Screen name="quick-add" options={sheet('Quick Add')} />
        <Stack.Screen name="barcode" options={sheet('Scan Barcode')} />
        <Stack.Screen name="picked" options={sheet('Picked Foods')} />
        <Stack.Screen name="(library)" options={{ presentation: 'modal' }} />
        <Stack.Screen name="foods/[id]/edit" options={sheet('Food')} />
        <Stack.Screen name="recipes/[id]/edit" options={sheet('Recipe')} />
        <Stack.Screen name="(ingredient)" options={{ presentation: 'modal' }} />
        <Stack.Screen name="log-weight" options={sheet('Log Weight')} />
        <Stack.Screen name="measure" options={sheet('Log Measurements')} />
        <Stack.Screen name="photo" options={sheet('Photo')} />
        <Stack.Screen name="check-in" options={sheet('Weekly Check-In')} />
        <Stack.Screen name="goal" options={sheet('Goal')} />
        <Stack.Screen name="program" options={sheet('Program')} />
        <Stack.Screen
          name="setup"
          options={{
            headerShown: true,
            title: 'Set Up Your Plan',
            presentation: 'fullScreenModal',
            gestureEnabled: false,
          }}
        />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  // A copy of the old app's data is left only when the app was killed while reading it.
  useEffect(deleteOldCopies, []);
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <SyncProvider>
          <MacroDataProvider>
            <PhotosProvider>
              <DiaryDateProvider>
                <LogBasketProvider>
                  <StatusBar style="auto" />
                  <RemindersKeeper />
                  <WidgetKeeper />
                  <HealthKeeper />
                  <NavigationTheme>
                    <Root />
                  </NavigationTheme>
                </LogBasketProvider>
              </DiaryDateProvider>
            </PhotosProvider>
          </MacroDataProvider>
        </SyncProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
