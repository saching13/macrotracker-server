import { apple } from '@macrotracker/design-tokens';
import { Icon, RowContent, rowLabel, useAppTheme } from '@macrotracker/native-ui';
import { Pressable, StyleSheet, View } from 'react-native';
import { ExerciseThumb } from '../../media/ui/exercise-media';
import type { LibraryExercise } from '../../workout/types';
import { exerciseDetail, sessionsText } from '../labels';

/** An exercise in a list: its picture, name, muscle and equipment, and in how many workouts it was. */
export function ExerciseRow({
  exercise,
  sessions,
  chevron = false,
  onPress,
}: {
  exercise: LibraryExercise;
  sessions: number;
  /** For a row that opens the exercise's screen, not one that picks it. */
  chevron?: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const detail = [exerciseDetail(exercise), sessions > 0 ? sessionsText(sessions) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rowLabel(exercise.title, undefined, detail)}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: colors.fill } : null]}
    >
      <ExerciseThumb media={exercise.catalog?.media ?? []} />
      <View style={styles.text}>
        <RowContent
          title={exercise.title}
          subtitle={detail}
          accessory={chevron ? <Icon name="chevron" size={14} color={colors.tertiaryLabel} /> : null}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: apple.metrics.margin },
  text: { flex: 1 },
});
