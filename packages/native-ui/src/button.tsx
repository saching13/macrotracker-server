import { apple } from '@macrotracker/design-tokens';
import { Pressable, StyleSheet } from 'react-native';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

/** One `prominent` button a screen at most; the rest are `tinted`, `plain`, rows or toolbar buttons. */
export function AppButton({
  title,
  onPress,
  kind = 'prominent',
  destructive = false,
  disabled = false,
  maxFontSizeMultiplier,
  testID,
}: {
  title: string;
  onPress: () => void;
  kind?: 'prominent' | 'tinted' | 'plain';
  destructive?: boolean;
  disabled?: boolean;
  /** Caps how much the title grows, for where room is short, as above a keyboard. */
  maxFontSizeMultiplier?: number;
  testID?: string;
}) {
  const { colors } = useAppTheme();
  const background =
    kind === 'plain'
      ? undefined
      : kind === 'tinted'
        ? colors.fill
        : destructive
          ? colors.red
          : colors.tintFill;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <AppText
        variant="headline"
        color={kind === 'prominent' ? 'onTint' : destructive ? 'red' : 'tintText'}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={styles.title}
      >
        {title}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    minWidth: apple.metrics.minTouch,
    borderRadius: 25,
    paddingHorizontal: 20,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { textAlign: 'center' },
});
