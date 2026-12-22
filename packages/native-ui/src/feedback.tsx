import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

/** The system's spinner, centered in the screen. */
export function Loading() {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.center, { backgroundColor: colors.groupedBackground }]}>
      <ActivityIndicator accessibilityLabel="Loading" />
    </View>
  );
}

/** Why something the person did failed; a screen reader says it at once. Nothing when null. */
export function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <AppText variant="footnote" color="red" accessibilityRole="alert" style={styles.error}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  error: { paddingHorizontal: 16 },
});
