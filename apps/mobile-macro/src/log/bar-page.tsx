import { apple } from '@macrotracker/design-tokens';
import { useAppTheme, useLargeText } from '@macrotracker/native-ui';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardHeight } from '../ui/keyboard';

/** A page that scrolls above a bar that's always at the bottom, over the keyboard when that's open. */
export function BarPage({ children, bar, testID }: { children: ReactNode; bar: ReactNode; testID?: string }) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>
      <ScrollView
        testID={testID}
        style={styles.fill}
        contentContainerStyle={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        // Scrolling leaves the keypad open: the numbers below follow what's typed.
        keyboardDismissMode="none"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      <BottomBar>{bar}</BottomBar>
    </View>
  );
}

/** The bar alone, for under a list. */
export function BottomBar({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  const { bottom } = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.groupedBackground,
          borderColor: colors.separator,
          paddingBottom: keyboard > 0 ? keyboard + 12 : Math.max(bottom, 12),
        },
      ]}
    >
      {children}
    </View>
  );
}

/** Two buttons side by side, or the main one (the last) on top at large text sizes. */
export function BarButtons({ children }: { children: ReactNode[] }) {
  const stacked = useLargeText();
  return (
    <View style={stacked ? styles.stacked : styles.buttons}>
      {children.map((b, i) => (
        <View key={i} style={stacked ? null : styles.fill}>
          {b}
        </View>
      ))}
    </View>
  );
}

const { margin } = apple.metrics;
const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { padding: margin, paddingBottom: margin * 2, gap: 24 },
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: margin, paddingTop: 12, gap: 10 },
  buttons: { flexDirection: 'row', gap: 10 },
  stacked: { flexDirection: 'column-reverse', gap: 10 },
});
