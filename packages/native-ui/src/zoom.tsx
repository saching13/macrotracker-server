import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Animated,
  type GestureResponderEvent,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from 'react-native';
import { MAX_ZOOM, type Point, WHOLE, type Zoom, fingers, zoomed } from './zoom-math.ts';

/** How far a double tap zooms in. */
const TAP_ZOOM = 2.5;

interface ZoomViewProps {
  width: number;
  height: number;
  /** False puts it back to its whole size, as for a photo swiped away. */
  active?: boolean;
  /** Centered in the frame, and no larger. */
  children: ReactNode;
  testID?: string;
}

/**
 * Pinch or double tap to zoom in, drag to look around, double tap to zoom
 * out. Not zoomed, a drag goes to the scroll views around it. The system's
 * zooming on iOS; Android's scroll views have none, so it's done here.
 */
export function ZoomView(p: ZoomViewProps) {
  return Platform.OS === 'ios' ? <SystemZoom {...p} /> : <TouchZoom {...p} />;
}

/** Calls `onDouble` with where on the view a second quick tap was. */
function useDoubleTap(onDouble: (at: Point) => void) {
  const down = useRef<(Point & { time: number }) | null>(null);
  const last = useRef<(Point & { time: number }) | null>(null);
  const near = (a: Point, b: Point, most: number) => Math.hypot(a.x - b.x, a.y - b.y) <= most;
  return {
    onTouchStart: ({ nativeEvent: e }: GestureResponderEvent) => {
      down.current = e.touches.length > 1 ? null : { x: e.pageX, y: e.pageY, time: e.timestamp };
    },
    onTouchEnd: ({ nativeEvent: e }: GestureResponderEvent) => {
      const from = down.current;
      const before = last.current;
      const now = { x: e.pageX, y: e.pageY, time: e.timestamp };
      down.current = null;
      last.current = null;
      // Held or dragged: not a tap.
      if (!from || now.time - from.time > 250 || !near(from, now, 10)) return;
      if (before && now.time - before.time < 450 && near(before, now, 40)) {
        onDouble({ x: e.locationX, y: e.locationY });
      } else last.current = now;
    },
  };
}

function SystemZoom({ width, height, active = true, children, testID }: ZoomViewProps) {
  const view = useRef<ScrollViewInstance>(null);
  const scale = useRef(1);
  const zoomTo = (x: number, y: number, by: number) =>
    view.current?.scrollResponderZoomTo({ x, y, width: width / by, height: height / by });
  useEffect(() => {
    if (!active && scale.current > 1) zoomTo(0, 0, 1);
  }, [active]);
  const taps = useDoubleTap(({ x, y }) => {
    if (scale.current > 1) zoomTo(0, 0, 1);
    else zoomTo(x - width / TAP_ZOOM / 2, y - height / TAP_ZOOM / 2, TAP_ZOOM);
  });
  return (
    <ScrollView
      ref={view}
      testID={testID}
      style={{ width, height }}
      contentContainerStyle={{ width, height }}
      minimumZoomScale={1}
      maximumZoomScale={MAX_ZOOM}
      // Not zoomed, there's nothing to scroll here: the drag is the pager's or the page's.
      alwaysBounceVertical={false}
      alwaysBounceHorizontal={false}
      contentInsetAdjustmentBehavior="never"
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      scrollsToTop={false}
      scrollEventThrottle={16}
      onScroll={(e) => (scale.current = e.nativeEvent.zoomScale ?? 1)}
    >
      <View style={[styles.middle, { width, height }]} {...taps}>
        {/* Not touched itself, so that a tap is measured from the frame. */}
        <View pointerEvents="none">{children}</View>
      </View>
    </ScrollView>
  );
}

function TouchZoom({ width, height, active = true, children, testID }: ZoomViewProps) {
  const at = useRef<Zoom>(WHOLE);
  const [drawn] = useState(() => ({
    scale: new Animated.Value(1),
    x: new Animated.Value(0),
    y: new Animated.Value(0),
  }));
  const move = (to: Zoom, duration = 0) => {
    at.current = to;
    for (const key of ['scale', 'x', 'y'] as const) {
      if (duration === 0) drawn[key].setValue(to[key]);
      else Animated.timing(drawn[key], { toValue: to[key], duration, useNativeDriver: true }).start();
    }
  };
  useEffect(() => {
    if (!active) move(WHOLE);
  }, [active]);

  const frame = { width, height };
  const taps = useDoubleTap(({ x, y }) => {
    const tapped = { x: x - width / 2, y: y - height / 2 };
    move(at.current.scale > 1 ? WHOLE : zoomed(WHOLE, TAP_ZOOM, tapped, { x: 0, y: 0 }, frame), 200);
  });

  /** Where the fingers were when the last one came or went, and the frame's middle on the screen. */
  const held = useRef({ count: 0, zoom: WHOLE, at: fingers([]), middle: { x: 0, y: 0 } });
  const hold = ({ nativeEvent: e }: GestureResponderEvent, middle: Point) => {
    held.current = { count: e.touches.length, zoom: at.current, at: fingers(e.touches), middle };
  };
  // Two fingers, or one while it's zoomed. Taken on the way down, before the scroll views around it move.
  const mine = (e: GestureResponderEvent) => e.nativeEvent.touches.length > 1 || at.current.scale > 1;
  return (
    <View
      testID={testID}
      style={[styles.clip, frame]}
      {...taps}
      onStartShouldSetResponderCapture={mine}
      onMoveShouldSetResponderCapture={mine}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        const { pageX, pageY, locationX, locationY } = e.nativeEvent;
        hold(e, { x: pageX - locationX + width / 2, y: pageY - locationY + height / 2 });
        // Keeps the scroll views around it still until the fingers lift.
        return true;
      }}
      onResponderMove={(e) => {
        const { count, zoom, at: from, middle } = held.current;
        const { touches } = e.nativeEvent;
        if (touches.length !== count) return hold(e, middle);
        const to = fingers(touches);
        const scale = from.apart > 0 ? (zoom.scale * to.apart) / from.apart : zoom.scale;
        const inFrame = (p: Point) => ({ x: p.x - middle.x, y: p.y - middle.y });
        move(zoomed(zoom, scale, inFrame(from), inFrame(to), frame));
      }}
    >
      {/* Not touched itself, so that every touch is measured from the frame, which doesn't move. */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.middle,
          frame,
          { transform: [{ translateX: drawn.x }, { translateY: drawn.y }, { scale: drawn.scale }] },
        ]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  middle: { alignItems: 'center', justifyContent: 'center' },
});
