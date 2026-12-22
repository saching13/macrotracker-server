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
