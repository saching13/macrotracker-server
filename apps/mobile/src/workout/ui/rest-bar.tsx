import { apple } from '@macrotracker/design-tokens';
import { AppText, useAppTheme } from '@macrotracker/native-ui';
import { Pressable, StyleSheet, View } from 'react-native';
import { clock } from '../fields';
import { type RestTimer, REST_STEP_SECONDS, restProgress, restRemaining } from '../rest';
import { MAX_TEXT_SCALE } from './set-columns';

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
  const { colors } = useAppTheme();
  const left = restRemaining(timer, now);
  const button = (text: string, label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { opacity: pressed ? 0.5 : 1 }]}
    >
      <AppText color="tintText" maxFontSizeMultiplier={MAX_TEXT_SCALE}>
        {text}
      </AppText>
    </Pressable>
  );
  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: colors.secondaryGroupedBackground, borderColor: colors.separator },
      ]}
      accessibilityLabel={`Rest, ${clock(left)} left`}
    >
      <View style={styles.row}>
        {button(`−${REST_STEP_SECONDS}`, `${REST_STEP_SECONDS} seconds less`, () => onAdjust(-1))}
        <AppText variant="title2" style={styles.time} maxFontSizeMultiplier={MAX_TEXT_SCALE}>
          {clock(left)}
        </AppText>
        {button(`+${REST_STEP_SECONDS}`, `${REST_STEP_SECONDS} seconds more`, () => onAdjust(1))}
        {button('Skip', 'Skip rest', onSkip)}
      </View>
      <View
        style={[
          styles.progress,
          { backgroundColor: colors.tint, width: `${(1 - restProgress(timer, now)) * 100}%` },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderRadius: apple.metrics.listRadius,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 6,
  },
  progress: { height: 3 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4 },
  time: { flex: 1, textAlign: 'center', fontWeight: '600', fontVariant: ['tabular-nums'] },
  button: { minWidth: 56, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
