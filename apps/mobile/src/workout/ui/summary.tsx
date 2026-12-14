import { space, typography } from '@macrotracker/design-tokens';
import { type WeightUnit, units } from '@macrotracker/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { RECORD_LABEL } from '../derive';
import { clock } from '../fields';
import type { FinishSummary } from '../live';

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** "12,345 kg" in the user's unit. */
export const volumeLabel = (kg: number, unit: WeightUnit) =>
  `${grouped.format(Math.round(units.kgToDisplay(kg, unit)))} ${units.massLabel(unit)}`;

/** Duration · volume · sets, as three figures. */
export function Stats({
  durationS,
  volumeKg,
  sets,
  unit,
}: {
  durationS: number;
  volumeKg: number;
  sets: number;
  unit: WeightUnit;
}) {
  const { colors } = useTheme();
  const item = (label: string, value: string) => (
    <View style={styles.stat} accessibilityLabel={`${label} ${value}`}>
      <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>{label}</Text>
      <Text style={[typography.headline, { color: colors.label, fontVariant: ['tabular-nums'] }]}>
        {value}
      </Text>
    </View>
  );
  return (
    <View style={styles.stats}>
      {item('Duration', clock(durationS))}
      {item('Volume', volumeLabel(volumeKg, unit))}
      {item('Sets', String(sets))}
    </View>
  );
}

/** The records a finished (or about to finish) session set. */
export function PrList({ prs }: { prs: FinishSummary['prs'] }) {
  const { colors } = useTheme();
  if (prs.length === 0) return null;
  return (
    <View style={{ gap: space.xs, marginTop: space.m }}>
      <Text style={[typography.headline, { color: colors.label }]}>
        {prs.length === 1 ? '1 personal record' : `${prs.length} personal records`}
      </Text>
      {prs.map((pr) => (
        <Text key={`${pr.exercise_id}-${pr.kind}`} style={[typography.body, { color: colors.label }]}>
          {pr.title}: {RECORD_LABEL[pr.kind]}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', gap: space.m },
  stat: { flex: 1 },
});
