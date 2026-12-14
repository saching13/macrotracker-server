import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, space, typography } from '@macrotracker/design-tokens';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { type Shade, enumLabel } from '../view';
import { BodyMap, DRAWN } from './body-map';

/** A tappable row with a chevron (opens a screen). */
export function LinkRow({
  title,
  detail,
  onPress,
  icon,
  testID,
}: {
  title: string;
  detail?: string;
  onPress: () => void;
  icon?: ComponentProps<typeof Ionicons>['name'];
  testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      {icon ? <Ionicons name={icon} size={20} color={colors.secondaryLabel} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[typography.body, { color: colors.label }]} numberOfLines={1}>
          {title}
        </Text>
        {detail ? (
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.tertiaryLabel} />
    </Pressable>
  );
}

/** A thin line between rows in a card. */
export function Divider() {
  const { colors } = useTheme();
  return (
    <View
      style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginLeft: space.l }}
    />
  );
}

/** A labeled figure: "Workouts / 128". */
export function Figure({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.figure} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[typography.title, { color: colors.label, fontVariant: ['tabular-nums'] }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
    </View>
  );
}

/** How many drawn muscles the legend lists; the figures show the rest. */
const LEGEND_DRAWN = 8;

const onFigure = (s: Shade) => DRAWN.front.has(s.muscle) || DRAWN.back.has(s.muscle);

/**
 * Front and back figures, and the shaded muscles as a list: the top drawn
 * ones, and every one a figure can't show (cardio, full body, other), which
 * the screen reader hears too.
 */
export function BodyGraph({ shades, empty }: { shades: readonly Shade[]; empty: string }) {
  const { colors } = useTheme();
  const offFigure = shades.filter((s) => !onFigure(s));
  const legend = [...shades.filter(onFigure).slice(0, LEGEND_DRAWN), ...offFigure];
  const line = (s: Shade) =>
    `${enumLabel(s.muscle)}${offFigure.includes(s) ? ' (not on the figure)' : ''}: ${s.text}`;
  return (
    <View>
      <View style={styles.figures}>
        <BodyMap side="front" shades={shades} />
        <BodyMap side="back" shades={shades} />
      </View>
      {shades.length === 0 ? (
        <Text style={[typography.footnote, { color: colors.secondaryLabel, textAlign: 'center' }]}>
          {empty}
        </Text>
      ) : (
        <View style={styles.legend} accessible accessibilityLabel={legend.map(line).join('. ')}>
          {legend.map((s) => (
            <Text key={s.muscle} style={[typography.footnote, { color: colors.secondaryLabel }]}>
              {line(s)}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
  figure: { flex: 1, minWidth: 0 },
  figures: { flexDirection: 'row', justifyContent: 'space-evenly', paddingVertical: space.m },
  legend: { gap: 2, paddingTop: space.s },
});
