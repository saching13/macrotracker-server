import { colors } from '@macrotracker/design-tokens';
import { useAppTheme } from '@macrotracker/native-ui';
import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { useReduceMotion } from './reduce-motion';

/**
 * The orb shown while the app starts: the four macro colors around a ring, turning.
 * Still under reduced motion.
 */
export function Orb({ size = 64 }: { size?: number }) {
  const macro = colors[useAppTheme().scheme];
  const reduceMotion = useReduceMotion();
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: size * 0.2,
        borderTopColor: macro.kcal,
        borderRightColor: macro.protein,
        borderBottomColor: macro.carb,
        borderLeftColor: macro.fat,
        transform: [{ rotate }],
      }}
    />
  );
}
