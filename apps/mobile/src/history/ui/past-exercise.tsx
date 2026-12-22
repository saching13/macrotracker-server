import { AppText, Icon, Section, useAppTheme } from '@macrotracker/native-ui';
import type { DistanceUnit, ExerciseType, RecordKind, WeightUnit } from '@macrotracker/shared';
import { StyleSheet, View } from 'react-native';
import { RECORD_LABEL } from '../../workout/derive';
import { SET_TYPE_LABEL, SET_TYPE_NAME, setSummary, trimNumber } from '../../workout/fields';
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
  const { colors } = useAppTheme();
  let n = 0;
  return (
    <Section>
      <View style={styles.body}>
        <View style={styles.names}>
          {superset ? (
            <AppText variant="footnote" color="tintText">
              {superset}
            </AppText>
          ) : null}
          <AppText variant="headline" accessibilityRole="header">
            {exercise.exercise_title}
          </AppText>
          {substitutedFor ? (
            <AppText variant="footnote" color="secondaryLabel">
              {`Instead of ${substitutedFor}`}
            </AppText>
          ) : null}
          {exercise.notes ? (
            <AppText variant="footnote" color="secondaryLabel">
              {exercise.notes}
            </AppText>
          ) : null}
          {sessionPrs.length ? (
            <View style={styles.sessionPr}>
              <Icon name="trophy" size={14} color={colors.yellow} />
              <AppText variant="footnote" style={styles.text}>
                {sessionPrs.map((k) => RECORD_LABEL[k]).join(', ')}
              </AppText>
            </View>
          ) : null}
        </View>
        {sets.map((s) => {
          if (s.type === 'normal') n++;
          const records = (prsBySet.get(s.id) ?? []).map((k) => RECORD_LABEL[k]).join(', ');
          const effort =
            s.rpe !== null ? `RPE ${trimNumber(s.rpe, 1)}` : s.rir !== null ? `RIR ${s.rir}` : null;
          const values = setSummary(s, type, unit, distanceUnit);
          const name = s.type === 'normal' ? `Set ${n}` : `${SET_TYPE_NAME[s.type]} set`;
          return (
            <View
              key={s.id}
              accessible
              accessibilityLabel={[
                name,
                values ?? 'nothing entered',
                effort,
                records ? `Personal record: ${records}` : null,
              ]
                .filter(Boolean)
                .join(', ')}
              style={styles.set}
              testID={`past-set-${s.id}`}
            >
              <AppText color="secondaryLabel" style={styles.badge}>
                {s.type === 'normal' ? String(n) : SET_TYPE_LABEL[s.type]}
              </AppText>
              <AppText style={styles.values}>
                {[values ?? '–', effort].filter((x) => x !== null).join(' · ')}
              </AppText>
              {records ? (
                <View style={[styles.pr, { backgroundColor: colors.yellow }]}>
                  <Icon name="trophy" size={11} color="#000" />
                  <AppText variant="caption" style={styles.prText}>
                    PR
                  </AppText>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  names: { gap: 1, paddingBottom: 6 },
  sessionPr: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 },
  text: { flexShrink: 1 },
  set: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 34, paddingVertical: 4 },
  badge: { minWidth: 28, fontVariant: ['tabular-nums'] },
  values: { flex: 1, fontVariant: ['tabular-nums'] },
  pr: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, borderRadius: 999 },
  prText: { color: '#000', fontWeight: '600' },
});
