import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { clock } from '../fields';
import { type RestTimer, REST_STEP_SECONDS, restProgress, restRemaining } from '../rest';

/** The running rest: time left (from the stored end time), −15 s, +15 s and Skip. */
export function RestBar({
  timer,
  now,
  onAdjust,
  onSkip,
}: {
  timer: RestTimer;
  now: number;
  onAdjust: (sign: -1 | 1) => void;
  onSkip: () => void;
}) {
  const { colors } = useTheme();
  const left = restRemaining(timer, now);
  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: colors.secondaryGroupedBackground, shadowColor: colors.glassShadow },
      ]}
      accessibilityLabel={`Rest, ${clock(left)} left`}
    >
      <View style={[styles.progress, { backgroundColor: colors.fill }]}>
        <View
          style={{
            width: `${(1 - restProgress(timer, now)) * 100}%`,
            height: '100%',
            backgroundColor: colors.kcal,
          }}
        />
      </View>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${REST_STEP_SECONDS} seconds less`}
          onPress={() => onAdjust(-1)}
          style={[styles.button, { backgroundColor: colors.fill }]}
        >
          <Text style={[typography.body, { color: colors.label }]}>−{REST_STEP_SECONDS}</Text>
        </Pressable>
        <Text style={[typography.title, styles.time, { color: colors.label }]}>{clock(left)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${REST_STEP_SECONDS} seconds more`}
          onPress={() => onAdjust(1)}
          style={[styles.button, { backgroundColor: colors.fill }]}
        >
          <Text style={[typography.body, { color: colors.label }]}>+{REST_STEP_SECONDS}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip rest"
          onPress={onSkip}
          style={[styles.button, { backgroundColor: colors.label }]}
        >
          <Text style={[typography.body, { color: colors.secondaryGroupedBackground, fontWeight: '600' }]}>
            Skip
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderRadius: radius.card,
    overflow: 'hidden',
    shadowOpacity: 1,
    shadowRadius: 16,
    elevation: 8,
  },
  progress: { height: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    padding: space.m,
  },
  time: { flex: 1, textAlign: 'center', fontVariant: ['tabular-nums'] },
  button: {
    minWidth: layout.minTouch,
    minHeight: 40,
    paddingHorizontal: space.m,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
