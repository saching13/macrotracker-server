import { AppText, useAppTheme, useTabBarRoom } from '@macrotracker/native-ui';
import { Pressable, StyleSheet, View } from 'react-native';

/** What a list leaves under its last row while the bar is over it. */
export const UNDO_ROOM = 64;

/** What was just deleted, with Undo, floating above the tab bar. */
export function UndoBar({ message, onUndo }: { message: string; onUndo: () => void }) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.bar,
        {
          bottom: useTabBarRoom() + 8,
          backgroundColor: colors.secondaryGroupedBackground,
          borderColor: colors.separator,
        },
      ]}
    >
      <AppText variant="subheadline" numberOfLines={2} style={styles.text}>
        {message}
      </AppText>
      <Pressable accessibilityRole="button" accessibilityLabel="Undo" onPress={onUndo} style={styles.button}>
        <AppText variant="headline" color="tintText">
          Undo
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingLeft: 16,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
  text: { flex: 1, paddingVertical: 8 },
  button: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
});
