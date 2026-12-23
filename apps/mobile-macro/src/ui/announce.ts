import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Has the screen reader say this whenever it changes to something: news on the
 * screen that nobody moved to. (Live regions exist only on Android.)
 */
export function useAnnounce(text: string | null): void {
  useEffect(() => {
    if (text) AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}
