import { type ColorScheme, type Colors, colors } from '@macrotracker/design-tokens';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, useColorScheme } from 'react-native';

export interface Theme {
  scheme: ColorScheme;
  colors: Colors;
  /** Glass becomes opaque when the reader asks for less transparency (iOS). */
  reduceTransparency: boolean;
}

function useAccessibilitySetting(
  read: () => Promise<boolean>,
  event: 'reduceTransparencyChanged' | 'reduceMotionChanged',
): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    read().then(
      (v) => live && setOn(v),
      () => undefined,
    );
    const sub = AccessibilityInfo.addEventListener(event, setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, [read, event]);
  return on;
}

export function useReduceMotion(): boolean {
  return useAccessibilitySetting(AccessibilityInfo.isReduceMotionEnabled, 'reduceMotionChanged');
}

export function useTheme(): Theme {
  const scheme: ColorScheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const reduceTransparency = useAccessibilitySetting(
    AccessibilityInfo.isReduceTransparencyEnabled,
    'reduceTransparencyChanged',
  );
  return { scheme, colors: colors[scheme], reduceTransparency };
}
