import { AppText, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DiaryDay } from '../data/types';
import { type MacroColor, useMacroColors } from '../ui/macro-colors';
import { type CaloriesShown, caloriesFigure, macroFigures } from './calories';

/**
 * A day's calories and macros against its targets, as the content of a card.
 * With `canSwitch`, tapping the number switches between left and eaten.
 */
export function DayTotals({
  day,
  unit,
  canSwitch = false,
}: {
  day: Pick<DiaryDay, 'totals' | 'targets'>;
  /** The account's energy unit. */
  unit: string;
  canSwitch?: boolean;
}) {
  const stacked = useLargeText();
  const macro = useMacroColors();
  const [show, setShow] = useState<CaloriesShown>('left');
  const { number, words, detail, share } = caloriesFigure(day, show, unit);
  const label = [`${number} ${words}`, detail].filter(Boolean).join(', ');
  const figure = (
    <View style={[styles.figure, stacked ? styles.stacked : null]}>
      <AppText style={stacked ? null : styles.grow}>
        <AppText variant="title2" style={styles.number}>
          {number}
        </AppText>
        <AppText color="secondaryLabel">{` ${words}`}</AppText>
      </AppText>
      {detail ? (
        <AppText variant="subheadline" color="secondaryLabel" style={styles.digits}>
          {detail}
        </AppText>
      ) : null}
    </View>
  );
  return (
    <View style={styles.card}>
      {canSwitch && day.targets ? (
        <Pressable
          testID="calories"
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={show === 'left' ? 'Shows calories eaten' : 'Shows calories left'}
          onPress={() => setShow(show === 'left' ? 'eaten' : 'left')}
          style={({ pressed }) => [styles.press, pressed ? styles.pressed : null]}
        >
          {figure}
        </Pressable>
      ) : (
        <View testID="calories" accessible accessibilityLabel={label}>
          {figure}
        </View>
      )}
      {share === null ? null : <Bar share={share} color={macro.calories} height={8} />}
      <View style={[styles.macros, stacked ? styles.stacked : null]}>
        {macroFigures(day).map(({ key, title, color, text, label: spoken, share: filled }) => (
          <View
            key={key}
            accessible
            accessibilityLabel={spoken}
            style={stacked ? styles.macroStacked : styles.macro}
          >
            <AppText variant="footnote" color="secondaryLabel">
              {title}
            </AppText>
            {filled === null ? null : <Bar share={filled} color={macro[color]} height={6} />}
            <AppText variant="footnote" style={styles.digits}>
              {text}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Only a picture of the numbers beside it, so screen readers skip it. */
function Bar({ share, color, height }: { share: number; color: MacroColor; height: number }) {
  const { colors } = useAppTheme();
  const shape = { height, borderRadius: height / 2 };
  return (
    <View
      testID="bar"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[shape, styles.track, { backgroundColor: colors.fill }]}
    >
      <View style={[shape, { width: `${share * 100}%`, backgroundColor: color.fill }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 14 },
  figure: { flexDirection: 'row', alignItems: 'baseline', columnGap: 12 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
  grow: { flex: 1 },
  number: { fontSize: 28, lineHeight: 34, fontVariant: ['tabular-nums'] },
  digits: { fontVariant: ['tabular-nums'] },
  // A full tap area, without moving the number.
  press: { minHeight: 44, marginVertical: -5, justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  macros: { flexDirection: 'row', gap: 16 },
  macro: { flex: 1, gap: 5 },
  macroStacked: { gap: 5 },
  track: { overflow: 'hidden' },
});
