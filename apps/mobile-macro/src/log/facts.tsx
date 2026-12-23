import { apple } from '@macrotracker/design-tokens';
import { AppText, Section, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import type { Macros } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
import { formatGrams, MACROS } from '../ui/format';
import { useMacroColors } from '../ui/macro-colors';
import { type FactRow, type Facts, labelRows, nutrientRows } from './nutrition';

/** Protein, carbs and fat, and how much of the day's targets each is. */
export function MacroShares({ macros, targets }: { macros: Macros; targets: Macros | null }) {
  const { colors } = useAppTheme();
  const macroColors = useMacroColors();
  const stacked = useLargeText();
  return (
    <Section footer={targets ? 'The bars show this food’s share of the day’s targets.' : undefined}>
      <View style={[styles.shares, { flexDirection: stacked ? 'column' : 'row' }]}>
        {MACROS.map(({ key, title, color }) => {
          const target = targets?.[key] ?? 0;
          const share = target > 0 ? macros[key] / target : null;
          const grams = formatGrams(macros[key]);
          const percent = share === null ? null : `${Math.round(share * 100)}%`;
          return (
            <View
              key={key}
              accessible
              accessibilityLabel={`${title}, ${grams}${percent ? `, ${percent} of the day’s target` : ''}`}
              style={stacked ? styles.wide : styles.share}
            >
              <AppText variant="footnote" color="secondaryLabel">
                {title}
              </AppText>
              {share === null ? null : (
                <View style={[styles.track, { backgroundColor: colors.fill }]}>
                  <View
                    style={[
                      styles.bar,
                      { width: `${Math.min(100, share * 100)}%`, backgroundColor: macroColors[color].fill },
                    ]}
                  />
                </View>
              )}
              <AppText variant="footnote" style={styles.number}>
                {percent ? `${grams} · ${percent}` : grams}
              </AppText>
            </View>
          );
        })}
      </View>
    </Section>
  );
}

function FactLine({ name, amount, daily, indent }: FactRow) {
  const stacked = useLargeText();
  return (
    <View
      accessible
      accessibilityLabel={`${name}, ${amount}${daily === null ? '' : `, ${daily}% of the daily value`}`}
      style={[styles.line, indent ? styles.indent : null, stacked ? styles.stackedLine : null]}
    >
      <AppText style={stacked ? null : styles.name}>{name}</AppText>
      <View style={styles.amounts}>
        <AppText style={[styles.number, stacked ? null : styles.right]}>{amount}</AppText>
        <AppText color="secondaryLabel" style={[styles.number, stacked ? null : styles.daily]}>
          {daily === null ? '' : `${daily}%`}
        </AppText>
      </View>
    </View>
  );
}

/** The whole label, then minerals and vitamins: only what the source lists. */
export function NutritionFacts({ facts, notes = [] }: { facts: Facts; notes?: readonly string[] }) {
  const groups = [
    { title: 'Nutrition Facts', rows: labelRows(facts) },
    { title: 'Minerals', rows: nutrientRows(facts, 'mineral') },
    { title: 'Vitamins', rows: nutrientRows(facts, 'vitamin') },
  ].filter((g) => g.rows.length > 0);
  const footer = [
    'Percentages are of the US daily values. Nutrients the source doesn’t list aren’t shown.',
    ...notes,
  ].join('\n');
  return groups.map((g, i) => (
    <Section key={g.title} title={g.title} footer={i === groups.length - 1 ? footer : undefined}>
      {g.rows.map((r) => (
        <FactLine {...r} key={r.key} />
      ))}
    </Section>
  ));
}

const { margin, minTouch } = apple.metrics;
const styles = StyleSheet.create({
  shares: { padding: margin, gap: margin },
  share: { flex: 1, gap: 5 },
  wide: { gap: 5 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3 },
  number: { fontVariant: ['tabular-nums'] },
  line: {
    minHeight: minTouch,
    paddingHorizontal: margin,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stackedLine: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  indent: { paddingLeft: margin * 2 },
  name: { flex: 1 },
  amounts: { flexDirection: 'row', gap: 10 },
  right: { textAlign: 'right' },
  daily: { minWidth: 56, textAlign: 'right' },
});
