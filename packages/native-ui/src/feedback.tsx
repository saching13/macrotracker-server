import { ActivityIndicator, StyleSheet, View } from 'react-native';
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

const styles = StyleSheet.create({ center: { flex: 1, alignItems: 'center', justifyContent: 'center' } });
