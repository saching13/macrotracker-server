import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, type KeyboardEvent, Platform } from 'react-native';

/**
 * How much of a screen that reaches the bottom of the display the keyboard
 * covers, to keep a bar at the bottom above it. 0 for a screen under another.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  const focused = useIsFocused();
  useEffect(() => {
    const change = (e: KeyboardEvent) => {
      Keyboard.scheduleLayoutAnimation(e);
      setHeight(Math.max(0, Dimensions.get('screen').height - e.endCoordinates.screenY));
    };
    const hide = (e: KeyboardEvent) => {
      Keyboard.scheduleLayoutAnimation(e);
      setHeight(0);
    };
    const subs =
      Platform.OS === 'ios'
        ? [
            Keyboard.addListener('keyboardWillChangeFrame', change),
            Keyboard.addListener('keyboardWillHide', hide),
          ]
        : [Keyboard.addListener('keyboardDidShow', change), Keyboard.addListener('keyboardDidHide', hide)];
    return () => subs.forEach((s) => s.remove());
  }, []);
  return focused ? height : 0;
}
