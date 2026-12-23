import { apple } from '@macrotracker/design-tokens';
import { Icon, RowContent, rowLabel, useAppTheme } from '@macrotracker/native-ui';
import { Pressable, StyleSheet, View } from 'react-native';

/**
 * A food or recipe in a list: its name, the serving, and that serving's
 * calories. Tapping it opens it; the button beside it, if there is one, adds
 * (or removes) it as it is.
 */
export function FoodRow({
  title,
  subtitle,
  value,
  unit,
  onPress,
  onAdd,
  onRemove,
  chevron = false,
  testID,
}: {
  title: string;
  /** The serving ("200 g"), after a brand if there is one. */
  subtitle?: string;
  /** The calories, as a number; `unit` is only spoken. */
  value?: string;
  unit?: string;
  onPress: () => void;
  onAdd?: () => void;
  onRemove?: () => void;
  /** For a row that only opens the food. */
  chevron?: boolean;
  testID?: string;
}) {
  const { colors } = useAppTheme();
  const button = onAdd
    ? { label: `Add ${title}`, icon: 'add' as const, color: colors.tintText, onPress: onAdd }
    : onRemove
      ? { label: `Remove ${title}`, icon: 'remove' as const, color: colors.red, onPress: onRemove }
      : null;
  return (
    <View style={styles.row}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={rowLabel(
          title,
          undefined,
          [subtitle, value && unit ? `${value} ${unit}` : value].filter(Boolean).join(', '),
        )}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed ? { backgroundColor: colors.fill } : null]}
      >
        <RowContent
          title={title}
          subtitle={subtitle}
          value={value}
          accessory={chevron ? <Icon name="chevron" size={14} color={colors.tertiaryLabel} /> : null}
        />
      </Pressable>
      {button ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={button.label}
          onPress={button.onPress}
          style={({ pressed }) => [styles.side, { opacity: pressed ? 0.5 : 1 }]}
        >
          <View style={[styles.circle, onAdd ? { backgroundColor: colors.fill } : null]}>
            <Icon name={button.icon} size={onAdd ? 17 : 22} color={button.color} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

const { margin, minTouch } = apple.metrics;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch' },
  main: { flex: 1 },
  // The whole height of the row, so it's easy to hit.
  side: {
    minWidth: minTouch + margin / 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: margin / 2,
  },
  circle: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
