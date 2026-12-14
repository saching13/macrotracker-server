import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space, typography } from '@macrotracker/design-tokens';
import type { DistanceUnit, ExerciseType, RecordKind, WeightUnit } from '@macrotracker/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { RECORD_LABEL } from '../../workout/derive';
import { SET_TYPE_LABEL, setSummary, trimNumber } from '../../workout/fields';
import type { WorkoutExerciseRow, WorkoutSetRow } from '../../workout/types';

/** One exercise of a past workout, read-only. */
export function PastExercise({
  exercise,
  sets,
  type,
  unit,
  distanceUnit,
  superset,
  substitutedFor,
  prsBySet,
  sessionPrs,
}: {
  exercise: WorkoutExerciseRow;
  sets: WorkoutSetRow[];
  type: ExerciseType;
  unit: WeightUnit;
  distanceUnit: DistanceUnit;
  superset: string | null;
  substitutedFor: string | null;
  prsBySet: ReadonlyMap<string, RecordKind[]>;
  sessionPrs: readonly RecordKind[];
}) {
  const { colors } = useTheme();
  let n = 0;
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.secondaryGroupedBackground },
        superset ? { borderLeftWidth: 4, borderLeftColor: colors.kcal } : null,
      ]}
      accessibilityLabel={`${exercise.exercise_title} exercise`}
    >
      {superset ? (
        <Text style={[typography.caption, { color: colors.kcal, fontWeight: '600' }]}>{superset}</Text>
      ) : null}
      <Text style={[typography.headline, { color: colors.label }]}>{exercise.exercise_title}</Text>
      {substitutedFor ? (
        <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
          Instead of {substitutedFor}
        </Text>
      ) : null}
      {exercise.notes ? (
        <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>{exercise.notes}</Text>
      ) : null}
      {sessionPrs.length ? (
        <View style={styles.line}>
          <Ionicons name="trophy" size={14} color={colors.fat} />
          <Text style={[typography.footnote, { color: colors.label }]}>
            {sessionPrs.map((k) => RECORD_LABEL[k]).join(', ')}
          </Text>
        </View>
      ) : null}
      {sets.map((s) => {
        if (s.type === 'normal') n++;
        const records = prsBySet.get(s.id) ?? [];
        const effort =
          s.rpe !== null ? `RPE ${trimNumber(s.rpe, 1)}` : s.rir !== null ? `RIR ${s.rir}` : null;
        return (
          <View key={s.id} style={styles.line} testID={`past-set-${s.id}`}>
            <Text style={[typography.body, styles.badge, { color: colors.secondaryLabel }]}>
              {s.type === 'normal' ? String(n) : SET_TYPE_LABEL[s.type]}
            </Text>
            <Text style={[typography.body, { color: colors.label, flex: 1 }]}>
              {setSummary(s, type, unit, distanceUnit) ?? '–'}
              {effort ? ` · ${effort}` : ''}
            </Text>
            {records.length ? (
              <View
                style={[styles.pr, { backgroundColor: colors.fat }]}
                accessibilityLabel={`Personal record: ${records.map((k) => RECORD_LABEL[k]).join(', ')}`}
              >
                <Ionicons name="trophy" size={11} color="#000" />
                <Text style={[typography.caption, { color: '#000', fontWeight: '700' }]}>PR</Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    padding: space.l,
    gap: space.xs,
    marginBottom: space.m,
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: 28 },
  badge: { width: 28, textAlign: 'center', fontWeight: '700' },
  pr: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
  },
});
