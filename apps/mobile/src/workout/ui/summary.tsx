import { space, typography } from '@macrotracker/design-tokens';
import { type WeightUnit, units } from '@macrotracker/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { RECORD_LABEL } from '../derive';
import { clock, weightLabel } from '../fields';
import type { FinishSummary } from '../live';
import type { PlannedExercise } from '../plan';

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

/** "100 kg × 5", "100 kg", "8 reps"; null with no target. */
export function targetLabel(t: { weight_kg: number | null; reps: number | null }, unit: WeightUnit) {
  const w = t.weight_kg !== null && t.weight_kg > 0 ? weightLabel(t.weight_kg, unit) : null;
  if (w !== null && t.reps !== null) return `${w} × ${t.reps}`;
  if (w !== null) return w;
  return t.reps !== null ? `${t.reps} reps` : null;
}

/** The routine's next session: each exercise's working-set targets and why (warm-ups left out). */
export function NextTargets({ plan, unit }: { plan: PlannedExercise[]; unit: WeightUnit }) {
  const { colors } = useTheme();
  const shown = plan
    .map((e) => ({ ...e, sets: e.sets.filter((s) => s.type !== 'warmup') }))
    .filter((e) => e.sets.some((s) => targetLabel(s, unit) !== null || s.reason !== null));
  if (shown.length === 0) return null;
  return (
    <View style={{ gap: space.s, marginTop: space.m }} testID="next-targets">
      <Text style={[typography.headline, { color: colors.label }]}>Next time</Text>
      {shown.map((e, i) => (
        <View key={`${e.exerciseId}-${i}`} style={{ gap: 2 }}>
          <Text style={[typography.body, { color: colors.label, fontWeight: '600' }]}>{e.title}</Text>
          {e.sets.map((s, j) => (
            <Text key={j} style={[typography.footnote, { color: colors.secondaryLabel }]}>
              {targetLabel(s, unit) ?? '–'}
              {s.reason ? ` · ${s.reason}` : ''}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', gap: space.m },
  stat: { flex: 1 },
});
