import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

const ACTION_WIDTH = 88;

/** Closes the row that's swiped open. One at a time, as the system's lists do. */
let closeOpen: (() => void) | null = null;

/** For a page's `onScrollBeginDrag`. Whether a row was open. */
export function closeOpenSwipe(): boolean {
  const close = closeOpen;
  closeOpen = null;
  close?.();
  return close !== null;
}

/**
 * A row that uncovers a destructive action when it's swiped left. It scrolls
 * sideways, so the system does the dragging. Offer the action somewhere else
 * too (a menu): not everyone finds, or can make, a swipe.
 */
export function SwipeRow({
  action,
  accessibilityLabel,
  onAction,
  testID,
  children,
}: {
  action: string;
  /** What exactly it does, such as "Delete set 1". */
  accessibilityLabel: string;
  onAction: () => void;
  testID?: string;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  // The window's width until the row's own is known.
  const [width, setWidth] = useState(useWindowDimensions().width);
  const scroll = useRef<ScrollViewInstance>(null);
  const close = useRef(() => scroll.current?.scrollTo({ x: 0, animated: true })).current;
  useEffect(
    () => () => {
      if (closeOpen === close) closeOpen = null;
    },
    [close],
  );
  const settled = (x: number) => {
    if (x > ACTION_WIDTH / 2) {
      if (closeOpen !== close) closeOpenSwipe();
      closeOpen = close;
    } else if (closeOpen === close) closeOpen = null;
  };
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <ScrollView
        ref={scroll}
        testID={testID}
        onScrollBeginDrag={() => {
          if (closeOpen !== close) closeOpenSwipe();
        }}
        // Let go fully open, it has nothing left to slow down, so no momentum event comes.
        onScrollEndDrag={(e) => settled((e.nativeEvent.targetContentOffset ?? e.nativeEvent.contentOffset).x)}
        onMomentumScrollEnd={(e) => settled(e.nativeEvent.contentOffset.x)}
        horizontal
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        snapToOffsets={[0, ACTION_WIDTH]}
        decelerationRate="fast"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
      >
        <View style={{ width }}>{children}</View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          onPress={onAction}
          style={[styles.action, { backgroundColor: colors.red }]}
        >
          {/* One line that fits the button: at large sizes a wrapped label made every row taller. */}
          <AppText
            color="onTint"
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.35}
            style={styles.label}
          >
            {action}
          </AppText>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  action: { width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center' },
  label: { paddingHorizontal: 8 },
});
