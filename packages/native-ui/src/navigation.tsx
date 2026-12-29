import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import type { SymbolViewProps } from 'expo-symbols';
import type { ComponentProps, ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Menu, type MenuItem } from './controls.tsx';
import { Icon, type IconName, sfSymbol } from './icon.tsx';
import { PlainAccessoryRoom } from './inset.tsx';
import { AppText } from './text.tsx';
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
  /**
   * `search`: the system's search tab, apart from the others on iOS 26 and
   * later. Don't also set `disableAutomaticSearchActivation`: on iOS 27 that
   * moves it in with the others.
   */
  role?: 'search';
  /**
   * Tapping it runs this and leaves the current tab showing, for a tab that
   * opens a screen over all of them. Its route must still exist, and send a
   * link to it somewhere else: only taps are stopped.
   */
  onPress?: () => void;
}

const PLAIN_ACCESSORY = { height: 56, gap: 8 };
/** The tab bars' heights without the safe area: UIKit's, and Material's. */
const TAB_BAR = { ios: 49, android: 80 };

/**
 * The system's tab bar. `accessory` floats above it, and beside it once
 * scrolling shrinks the bar (iOS 26). Older iOS and Android have no such
 * part, so it sits in a plain bar there.
 */
export function AppTabs({ tabs, accessory }: { tabs: readonly TabSpec[]; accessory?: ReactNode }) {
  const { colors } = useAppTheme();
  const { bottom } = useSafeAreaInsets();
  const system = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;
  const bar = (
    // Material names only the selected one of more than three tabs, unless told to.
    <NativeTabs minimizeBehavior="onScrollDown" tintColor={colors.tint} labelVisibilityMode="labeled">
      {accessory && system ? <NativeTabs.BottomAccessory>{accessory}</NativeTabs.BottomAccessory> : null}
      {tabs.map((t) => (
        <NativeTabs.Trigger
          key={t.name}
          name={t.name}
          testID={t.testID}
          {...(t.role ? { role: t.role } : {})}
          {...(t.onPress
            ? { disabled: true, accessibilityLabel: t.title, listeners: { tabPress: t.onPress } }
            : {})}
        >
          <NativeTabs.Trigger.Label>{t.title}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={t.sf} md={t.md} />
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
  if (system) return bar;
  return (
    <PlainAccessoryRoom value={accessory ? PLAIN_ACCESSORY.height + PLAIN_ACCESSORY.gap * 2 : 0}>
      <View style={styles.tabs}>
        {bar}
        {accessory ? (
          <View
            testID="plain-accessory"
            style={[
              styles.accessory,
              {
                bottom: bottom + TAB_BAR[Platform.OS === 'ios' ? 'ios' : 'android'] + PLAIN_ACCESSORY.gap,
                backgroundColor: colors.secondaryGroupedBackground,
                borderColor: colors.separator,
              },
            ]}
          >
            {accessory}
          </View>
        ) : null}
      </View>
    </PlainAccessoryRoom>
  );
}

/** How far above a tab screen's bottom edge a floating part must sit: iOS draws the tab bar over the screen. */
export function useTabBarRoom(): number {
  const { bottom } = useSafeAreaInsets();
  return Platform.OS === 'ios' ? bottom + TAB_BAR.ios : 0;
}

/** Around the root navigator: without it, navigation bars keep their light look in dark mode. */
export function NavigationTheme({ children }: { children: ReactNode }) {
  const { scheme } = useAppTheme();
  return <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>{children}</ThemeProvider>;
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

export interface HeaderAction {
  /** Left out, the button shows its label. */
  icon?: IconName;
  /** What a screen reader says, and the text of a button with no icon. */
  label: string;
  /** What a button with no icon shows, when that alone wouldn't say what it's for ("12:40"). */
  text?: string;
  /** The screen's main action, such as Save. */
  prominent?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  /** The button is doing something now, such as a filter that's on: its icon is blue. */
  active?: boolean;
  /** Opens this menu instead. */
  menu?: readonly MenuItem[];
}

/** A menu's items for the iOS toolbar. Called, not rendered: the toolbar takes only its own parts as children. */
const toolbarItem = (i: MenuItem): ReactNode =>
  i.submenu ? (
    <Stack.Toolbar.Menu key={i.key} icon={i.icon ? sfSymbol(i.icon) : undefined} title={i.title}>
      {i.submenu.map(toolbarItem)}
    </Stack.Toolbar.Menu>
  ) : (
    <Stack.Toolbar.MenuAction
      key={i.key}
      icon={i.icon ? sfSymbol(i.icon) : undefined}
      isOn={i.checked}
      destructive={i.destructive}
      disabled={i.disabled}
      onPress={i.onPress}
    >
      {i.title}
    </Stack.Toolbar.MenuAction>
  );

/** Buttons in the current screen's navigation bar. */
export function HeaderActions({
  placement = 'right',
  actions,
}: {
  placement?: 'left' | 'right';
  actions: readonly HeaderAction[];
}) {
  const { hex } = useAppTheme();
  if (Platform.OS === 'ios') {
    return (
      <Stack.Toolbar placement={placement}>
        {actions.map((a) =>
          a.menu ? (
            <Stack.Toolbar.Menu
              key={a.label}
              icon={a.icon ? sfSymbol(a.icon) : undefined}
              title={a.icon ? undefined : a.label}
              accessibilityLabel={a.label}
              tintColor={a.active ? hex.tint : undefined}
            >
              {a.menu.map(toolbarItem)}
            </Stack.Toolbar.Menu>
          ) : (
            <Stack.Toolbar.Button
              key={a.label}
              icon={a.icon ? sfSymbol(a.icon) : undefined}
              accessibilityLabel={a.label}
              variant={a.prominent ? 'done' : 'plain'}
              tintColor={a.prominent ? hex.tintFill : undefined}
              disabled={a.disabled}
              onPress={a.onPress}
            >
              {a.icon ? undefined : (a.text ?? a.label)}
            </Stack.Toolbar.Button>
          ),
        )}
      </Stack.Toolbar>
    );
  }
  const buttons = () => (
    <View style={[styles.actions, placement === 'left' ? styles.beforeTitle : null]}>
      {actions.map((a) =>
        a.menu ? (
          <Menu key={a.label} items={a.menu} accessibilityLabel={a.label}>
            <View style={styles.action}>
              <Icon name={a.icon ?? 'more'} size={24} color={a.active ? hex.tint : undefined} />
            </View>
          </Menu>
        ) : (
          <Pressable
            key={a.label}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            accessibilityState={{ disabled: a.disabled ?? false }}
            disabled={a.disabled}
            onPress={a.onPress}
            style={[styles.action, a.disabled ? styles.disabled : null]}
          >
            {a.icon ? (
              <Icon name={a.icon} size={24} />
            ) : (
              <AppText variant="headline" color="tintText">
                {a.text ?? a.label}
              </AppText>
            )}
          </Pressable>
        ),
      )}
    </View>
  );
  return <Stack.Screen options={placement === 'left' ? { headerLeft: buttons } : { headerRight: buttons }} />;
}

const styles = StyleSheet.create({
  tabs: { flex: 1 },
  accessory: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: PLAIN_ACCESSORY.height,
    borderRadius: PLAIN_ACCESSORY.height / 2,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  actions: { flexDirection: 'row' },
  // Android puts the title right against what's to its left.
  beforeTitle: { marginEnd: 16 },
  // Material's smallest touch target.
  action: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
});
