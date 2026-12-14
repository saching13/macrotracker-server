import { radius, space, typography } from '@macrotracker/design-tokens';
import { useMemo, useRef, useState } from 'react';
import { Image, PanResponder, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { frameSize, nudge, splitAt } from '../photos';

export interface SlideImage {
  uri: string;
  width: number;
  height: number;
  label: string;
}

/**
 * Before and after in one frame (sized from "before"; each photo is fitted
 * into it whole, so one of another shape is letterboxed, never cropped): "before" shows left of the divider and
 * "after" right of it; drag anywhere to move the divider. With a screen
 * reader it's an adjustable control (swipe up or down to move it by 10%).
 */
export function CompareSlider({
  before,
  after,
  width,
  maxHeight,
  initial = 0.5,
}: {
  before: SlideImage;
  after: SlideImage;
  width: number;
  maxHeight: number;
  initial?: number;
}) {
  const { colors } = useTheme();
  const [split, setSplit] = useState(initial);
  const frame = frameSize(before, width, maxHeight);
  const grantX = useRef(0);
  const w = useRef(frame.width);
  w.current = frame.width;

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // Not to a scroll view: the drag is the divider's.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          grantX.current = e.nativeEvent.locationX;
          setSplit(splitAt(grantX.current, w.current));
        },
        onPanResponderMove: (_e, g) => setSplit(splitAt(grantX.current + g.dx, w.current)),
      }),
    [],
  );

  const at = Math.round(split * frame.width);
  const percent = Math.round(split * 100);
  return (
    <View
      testID="compare-slider"
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Before ${before.label}, after ${after.label}`}
      accessibilityValue={{ min: 0, max: 100, now: percent, text: `${percent}% before` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) =>
        setSplit((s) => nudge(s, e.nativeEvent.actionName === 'increment' ? 0.1 : -0.1))
      }
      style={[styles.frame, { width: frame.width, height: frame.height, backgroundColor: colors.fill }]}
      {...pan.panHandlers}
    >
      <Image
        testID="compare-after-image"
        source={{ uri: after.uri }}
        style={[StyleSheet.absoluteFill, { width: frame.width, height: frame.height }]}
        resizeMode="contain"
        pointerEvents="none"
      />
      <View
        testID="compare-before"
        pointerEvents="none"
        style={[styles.clip, { width: at, height: frame.height }]}
      >
        <Image
          testID="compare-before-image"
          source={{ uri: before.uri }}
          style={{ width: frame.width, height: frame.height }}
          resizeMode="contain"
        />
      </View>
      <View
        pointerEvents="none"
        style={[styles.divider, { left: Math.max(0, at - 1), height: frame.height, backgroundColor: '#fff' }]}
      />
      <View pointerEvents="none" style={[styles.tag, styles.tagLeft]}>
        <Text style={[typography.caption, styles.tagText]}>Before · {before.label}</Text>
      </View>
      <View pointerEvents="none" style={[styles.tag, styles.tagRight]}>
        <Text style={[typography.caption, styles.tagText]}>After · {after.label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { borderRadius: radius.card, overflow: 'hidden', alignSelf: 'center' },
  clip: { position: 'absolute', left: 0, top: 0, overflow: 'hidden' },
  divider: { position: 'absolute', top: 0, width: 2 },
  tag: {
    position: 'absolute',
    top: space.s,
    paddingHorizontal: space.s,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  tagLeft: { left: space.s },
  tagRight: { right: space.s },
  tagText: { color: '#fff' },
});
