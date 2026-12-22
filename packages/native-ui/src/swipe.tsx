import { type ReactNode, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

const ACTION_WIDTH = 88;

/**
 * A row that uncovers a destructive action when it's swiped left. It scrolls
 * sideways, so the system does the dragging. Offer the action somewhere else
 * too (a menu): not everyone finds, or can make, a swipe.
 */
export function SwipeRow({
  action,
  accessibilityLabel,
  onAction,
  children,
}: {
  action: string;
  /** What exactly it does, such as "Delete set 1". */
  accessibilityLabel: string;
  onAction: () => void;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  // The window's width until the row's own is known.
  const [width, setWidth] = useState(useWindowDimensions().width);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <ScrollView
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
