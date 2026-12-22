import { type EffectCallback, type ReactNode, useEffect } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

/** For a screen tested without a navigator: its header buttons, rendered in place. */
export const Stack = {
  Screen: ({ options }: { options?: { title?: string; headerTitle?: unknown } }) =>
    typeof options?.headerTitle === 'function' ? (
      <>{(options.headerTitle as () => ReactNode)()}</>
    ) : options?.title ? (
      <Text>{options.title}</Text>
    ) : null,
  SearchBar: (p: {
    placeholder?: string;
    onChangeText?: (e: { nativeEvent: { text: string } }) => void;
    onCancelButtonPress?: () => void;
  }) => (
    <TextInput
      accessibilityLabel={p.placeholder}
      onChangeText={(text) => p.onChangeText?.({ nativeEvent: { text } })}
    />
  ),
  Toolbar: Object.assign(({ children }: { children?: ReactNode }) => <>{children}</>, {
    Button: (p: {
      children?: ReactNode;
      accessibilityLabel?: string;
      disabled?: boolean;
      onPress?: () => void;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={p.accessibilityLabel}
        disabled={p.disabled}
        onPress={p.onPress}
      >
        <Text>{p.children}</Text>
      </Pressable>
    ),
    /** Always open, like the stand-in for the other system menus. */
    Menu: (p: { children?: ReactNode; accessibilityLabel?: string }) => (
      <View accessibilityLabel={p.accessibilityLabel}>{p.children}</View>
    ),
    MenuAction: (p: { children?: ReactNode; disabled?: boolean; isOn?: boolean; onPress?: () => void }) => (
      <Pressable
        accessibilityRole="menuitem"
        accessibilityLabel={String(p.children)}
        accessibilityState={{ disabled: p.disabled ?? false, checked: p.isOn }}
        disabled={p.disabled}
        onPress={p.onPress}
      >
        <Text />
      </Pressable>
    ),
  }),
};

/** The screen under test is always the one in front, and nothing asks to leave it. */
export const useFocusEffect = (effect: EffectCallback) => useEffect(effect, [effect]);
type Opened = (e: { data: { closing: boolean } }) => void;
const opened = new Set<Opened>();
/** The sheet under test has finished opening. */
export const finishOpening = () => opened.forEach((done) => done({ data: { closing: false } }));
const navigation = {
  addListener: (event: string, done: Opened) => {
    if (event === 'transitionEnd') opened.add(done);
    return () => void opened.delete(done);
  },
};
export const useNavigation = () => navigation;
let mockFocused = true;
/** Puts another screen (a sheet) in front of the one under test, from its next render. */
export const setFocused = (on: boolean) => void (mockFocused = on);
export const useIsFocused = () => mockFocused;
export const usePreventRemove = () => undefined;
