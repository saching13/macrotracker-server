import { Slider } from '@expo/ui/community/slider';
import { apple } from '@macrotracker/design-tokens';
import { Platform, StyleSheet, View } from 'react-native';
import { RowContent } from './list.tsx';
import { useAppTheme } from './theme.tsx';

/** For a position that should be a whole number of steps, but for rounding noise. */
const NOISE = 1e-6;

/** How many decimals a number is written with. */
function decimals(n: number): number {
  let d = 0;
  while (d < 12 && Number(n.toFixed(d)) !== n) d++;
  return d;
}

/**
 * A row to set a number by sliding, its value in words beside the title.
 * `onChange` gets whole steps from `min`, never past `max`. A `value` between
 * two steps stays as it is until it's moved. Screen readers get one control:
 * the title, `valueText`, and a step at a time.
 */
export function SliderRow({
  title,
  value,
  valueText,
  min,
  max,
  step,
  onChange,
  testID,
}: {
  title: string;
  value: number;
  valueText: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  /** Of the row; the system's slider in it is `<testID>-slider`. */
  testID?: string;
}) {
  const { hex } = useAppTheme();
  const steps = Math.max(0, Math.floor((max - min) / step + NOISE));
  const position = (v: number) => (v - min) / step;
  const report = (k: number) => {
    const whole = Math.max(0, Math.min(steps, k));
    onChange(Number((min + whole * step).toFixed(Math.max(decimals(min), decimals(step)))));
  };
  // Nothing moves past an end, even from a value beyond it.
  const nudge = (by: 1 | -1) => {
    const at = position(value);
    const k = by === 1 ? Math.floor(at + NOISE) + 1 : Math.ceil(at - NOISE) - 1;
    if (by === 1 ? k <= steps : k >= 0) report(k);
  };
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={title}
      accessibilityValue={{ text: valueText }}
      accessibilityState={{ disabled: steps === 0 }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => nudge(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      <RowContent title={title} value={valueText} />
      <View style={styles.slider} importantForAccessibility="no-hide-descendants">
        <Slider
          testID={testID && `${testID}-slider`}
          // The system reports a value it has to clamp as if it were moved there.
          value={Math.max(min, Math.min(max, value))}
          minimumValue={min}
          // iOS stops the app over a range shorter than a step.
          maximumValue={Math.max(max, min + step)}
          step={step}
          disabled={steps === 0}
          onValueChange={(v) => report(Math.round(position(v)))}
          // iOS uses the system's blue; Android would take a color from the wallpaper.
          {...(Platform.OS === 'android'
            ? { minimumTrackTintColor: hex.tint, maximumTrackTintColor: hex.fill, thumbTintColor: hex.tint }
            : null)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slider: {
    minHeight: apple.metrics.minTouch,
    justifyContent: 'center',
    paddingHorizontal: apple.metrics.margin,
    paddingBottom: 8,
  },
});
