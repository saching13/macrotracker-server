import { Stack } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import type { SymbolViewProps } from 'expo-symbols';
import type { ComponentProps, ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName, sfSymbol } from './icon.tsx';
import { useAppTheme } from './theme.tsx';

type SFSymbol = Extract<SymbolViewProps['name'], string>;
type MaterialSymbol = NonNullable<Exclude<SymbolViewProps['name'], string>['android']>;
type StackOptions = Exclude<
  NonNullable<ComponentProps<typeof Stack>['screenOptions']>,
  (...args: never[]) => unknown
>;

export interface TabSpec {
  /** The tab's route, such as `(workout)`. */
  name: string;
  title: string;
  /** SF Symbols, for iOS. */
  sf: { default: SFSymbol; selected: SFSymbol };
  /** The Material Symbol, for Android. */
  md: MaterialSymbol;
  testID: string;
}

/** The system's tab bar. `accessory` floats above it, and beside it once scrolling shrinks the bar (iOS 26). */
export function AppTabs({ tabs, accessory }: { tabs: readonly TabSpec[]; accessory?: ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <NativeTabs minimizeBehavior="onScrollDown" tintColor={colors.tint}>
      {accessory ? <NativeTabs.BottomAccessory>{accessory}</NativeTabs.BottomAccessory> : null}
      {tabs.map((t) => (
        <NativeTabs.Trigger key={t.name} name={t.name} testID={t.testID}>
          <NativeTabs.Trigger.Label>{t.title}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={t.sf} md={t.md} />
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}

/** The system's navigation bar. iOS draws its own background; Android's matches the page. */
export function useStackOptions(): StackOptions {
  const { colors } = useAppTheme();
  return {
    headerTintColor: colors.label as string,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: colors.groupedBackground },
    ...(Platform.OS === 'ios'
      ? {}
      : {
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.groupedBackground as string },
        }),
  };
}

/** For each tab's root screen. */
export const largeTitle: StackOptions = { headerLargeTitleEnabled: true };

/** Bottom padding for a scrolling page: iOS insets the page itself, Android leaves it to the app. */
export function usePageBottomInset(): number {
  const { bottom } = useSafeAreaInsets();
  return Platform.OS === 'ios' ? 0 : bottom;
}

export interface HeaderAction {
  icon: IconName;
  /** What a screen reader says: the button shows only its icon. */
  label: string;
  onPress: () => void;
}

/** Icon buttons in the current screen's navigation bar. */
export function HeaderActions({
  placement = 'right',
  actions,
}: {
  placement?: 'left' | 'right';
  actions: readonly HeaderAction[];
}) {
  if (Platform.OS === 'ios') {
    return (
      <Stack.Toolbar placement={placement}>
        {actions.map((a) => (
          <Stack.Toolbar.Button
            key={a.label}
            icon={sfSymbol(a.icon)}
            accessibilityLabel={a.label}
            onPress={a.onPress}
          />
        ))}
      </Stack.Toolbar>
    );
  }
  const buttons = () => (
    <View style={styles.actions}>
      {actions.map((a) => (
        <Pressable
          key={a.label}
          accessibilityRole="button"
          accessibilityLabel={a.label}
          onPress={a.onPress}
          style={styles.action}
        >
          <Icon name={a.icon} size={24} />
        </Pressable>
      ))}
    </View>
  );
  return <Stack.Screen options={placement === 'left' ? { headerLeft: buttons } : { headerRight: buttons }} />;
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row' },
  // Material's smallest touch target.
  action: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
