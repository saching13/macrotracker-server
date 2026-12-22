import { space } from '@macrotracker/design-tokens';
import { AppText, useLargeText } from '@macrotracker/native-ui';
import { type WeightUnit, units } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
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
  const stacked = useLargeText();
  const item = (label: string, value: string) => (
    <View style={stacked ? null : styles.stat} accessibilityLabel={`${label} ${value}`}>
      <AppText variant="footnote" color="secondaryLabel">
        {label}
      </AppText>
      <AppText variant="headline" style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </AppText>
    </View>
  );
  return (
    <View style={stacked ? styles.stacked : styles.stats}>
      {item('Duration', clock(durationS))}
      {item('Volume', volumeLabel(volumeKg, unit))}
      {item('Sets', String(sets))}
    </View>
  );
}

/** The records a finished (or about to finish) session set. */
export function PrList({ prs }: { prs: FinishSummary['prs'] }) {
  if (prs.length === 0) return null;
  return (
    <View style={{ gap: space.xs, marginTop: space.m }}>
      <AppText variant="headline">
        {prs.length === 1 ? '1 personal record' : `${prs.length} personal records`}
      </AppText>
      {prs.map((pr) => (
        <AppText key={`${pr.exercise_id}-${pr.kind}`}>
          {pr.title}: {RECORD_LABEL[pr.kind]}
        </AppText>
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
  const shown = plan
    .map((e) => ({ ...e, sets: e.sets.filter((s) => s.type !== 'warmup') }))
    .filter((e) => e.sets.some((s) => targetLabel(s, unit) !== null || s.reason !== null));
  if (shown.length === 0) return null;
  return (
    <View style={{ gap: space.s, marginTop: space.m }} testID="next-targets">
      <AppText variant="headline">Next time</AppText>
      {shown.map((e, i) => (
        <View key={`${e.exerciseId}-${i}`} style={{ gap: 2 }}>
          <AppText style={{ fontWeight: '600' }}>{e.title}</AppText>
          {e.sets.map((s, j) => (
            <AppText key={j} variant="footnote" color="secondaryLabel">
              {targetLabel(s, unit) ?? '–'}
              {s.reason ? ` · ${s.reason}` : ''}
            </AppText>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stacked: { gap: space.s },
  stats: { flexDirection: 'row', gap: space.m },
  stat: { flex: 1 },
});
