import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, space, typography } from '@macrotracker/design-tokens';
import { AppText, HBar } from '@macrotracker/native-ui';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { type DistributionRow, type Shade, percentText } from '../view';
import { BodyMap } from './body-map';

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

/** Front and back figures, shaded; `empty` says why when nothing is. */
export function BodyGraph({ shades, empty }: { shades: readonly Shade[]; empty: string }) {
  return (
    <View style={styles.graph}>
      <View style={styles.figures}>
        <BodyMap side="front" shades={shades} />
        <BodyMap side="back" shades={shades} />
      </View>
      {shades.length === 0 ? (
        <AppText variant="subheadline" color="secondaryLabel" style={styles.empty}>
          {empty}
        </AppText>
      ) : null}
    </View>
  );
}

/** Rows that aren't list rows (bars, a chart), inset like the rows around them. */
export function Block({ children }: { children: ReactNode }) {
  return <View style={styles.block}>{children}</View>;
}

/** Each muscle's share of sets, and under it the thin bar of the period before when there's one to compare. */
export function ShareBars({ rows, compare }: { rows: readonly DistributionRow[]; compare: boolean }) {
  const max = Math.max(0, ...rows.flatMap((r) => [r.current, r.previous]));
  const part = (share: number) => (max > 0 ? share / max : 0);
  return (
    <Block>
      {rows.map((r) => (
        <HBar
          key={r.muscle}
          label={r.label}
          fraction={part(r.current)}
          previous={compare ? part(r.previous) : undefined}
          text={
            compare ? `${percentText(r.current)} (was ${percentText(r.previous)})` : percentText(r.current)
          }
        />
      ))}
    </Block>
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
  graph: { padding: 16, gap: 12 },
  figures: { flexDirection: 'row', justifyContent: 'space-evenly' },
  empty: { textAlign: 'center' },
  block: { paddingHorizontal: 16, paddingVertical: 8 },
});
