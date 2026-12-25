import { useRef } from 'react';
import type { GestureResponderEvent } from 'react-native';

/** How far a finger goes before it counts as dragging. */
const DRAG = 4;

/**
 * For the view around a chart: a sideways drag picks what's under the finger,
 * and a vertical one scrolls the page.
 */
export function useSidewaysDrag(pick: (e: GestureResponderEvent) => void) {
  const start = useRef({ x: 0, y: 0 });
  return {
    onStartShouldSetResponderCapture: (e: GestureResponderEvent) => {
      start.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      return false;
    },
    // A sideways drag is taken over from the press inside; any other goes to the page.
    onMoveShouldSetResponder: (e: GestureResponderEvent) => {
      const dx = Math.abs(e.nativeEvent.pageX - start.current.x);
      return dx > DRAG && dx > Math.abs(e.nativeEvent.pageY - start.current.y);
    },
    onResponderGrant: (e: GestureResponderEvent) => {
      pick(e);
      // React Native then keeps the page from scrolling until the finger lifts.
      return true;
    },
    onResponderMove: pick,
    onResponderTerminationRequest: () => false,
  };
}
