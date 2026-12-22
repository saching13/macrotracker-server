import { AppText, Icon, useAppTheme } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import { clock } from '../fields';
import { useLiveWorkout } from '../provider';
import { restRemaining } from '../rest';
import { MAX_TEXT_SCALE } from './set-columns';
import { useNow } from './use-now';

/** The minimized workout, above the tab bar: its name, rest and time. Tapping it opens the workout. */
export function WorkoutAccessory() {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  const { colors } = useAppTheme();
  const session = snap?.session ?? null;
  const now = useNow(session !== null);
  if (!snap || !session) return null;
  const time = clock((now - Date.parse(session.workout.started_at)) / 1000);
  const rest = snap.rest ? `Rest ${clock(restRemaining(snap.rest, now))}` : null;
  return (
    <Pressable
      testID="workout-bar"
      accessibilityRole="button"
      accessibilityLabel={[session.workout.title, rest, time].filter(Boolean).join(', ')}
      accessibilityHint="Opens the workout"
      onPress={() => router.navigate('/workout')}
      style={styles.bar}
    >
      <Icon name="workout" size={18} color={colors.tint} />
      <AppText
        variant="subheadline"
        numberOfLines={1}
        maxFontSizeMultiplier={MAX_TEXT_SCALE}
        style={styles.title}
      >
        {session.workout.title}
      </AppText>
      {rest ? (
        <AppText
          variant="subheadline"
          color="tintText"
          maxFontSizeMultiplier={MAX_TEXT_SCALE}
          style={styles.figures}
        >
          {rest}
        </AppText>
      ) : null}
      <AppText
        variant="subheadline"
        color="secondaryLabel"
        maxFontSizeMultiplier={MAX_TEXT_SCALE}
        style={styles.figures}
      >
        {time}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18 },
  title: { flex: 1, fontWeight: '600' },
  figures: { fontVariant: ['tabular-nums'] },
});
