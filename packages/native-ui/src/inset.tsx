import { useIsFocused } from 'expo-router';
import { createContext, useContext } from 'react';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Room a page leaves for the plain accessory above the tabs (`AppTabs`). */
export const PlainAccessoryRoom = createContext(0);

/** Bottom padding for a scrolling page: iOS insets the page itself, Android leaves it to the app. */
export function usePageBottomInset(): number {
  const { bottom } = useSafeAreaInsets();
  return useContext(PlainAccessoryRoom) + (Platform.OS === 'ios' ? 0 : bottom);
}

/** Top padding for a page with no header: iOS insets the page itself, Android leaves it to the app. */
export function useNoHeaderTopInset(): number {
  const { top } = useSafeAreaInsets();
  return Platform.OS === 'ios' ? 0 : top;
}

/**
 * For a scroll view's `automaticallyAdjustKeyboardInsets`: only the screen in
 * front makes room for the keyboard. React Native moves every scroll view that
 * has it on, so one under a sheet would be left scrolled away.
 */
export const useKeyboardRoom = (): boolean => useIsFocused();
