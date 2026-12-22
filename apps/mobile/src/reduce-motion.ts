import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** The system's Reduce Motion setting, followed while mounted. */
export function useReduceMotion(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (v) => live && setOn(v),
      () => undefined,
    );
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return on;
}
