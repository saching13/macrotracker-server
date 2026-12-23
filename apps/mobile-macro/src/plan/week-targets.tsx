import { AppText, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import type { engine, Macros } from '@macrotracker/shared';
import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { type Energy, useEnergy } from '../ui/energy';
import { dateLabel, MACROS, weekdayName, wholeNumber } from '../ui/format';
import { useMacroColors } from '../ui/macro-colors';

/** The three blocks together, without the gaps between them. */
const ROOM = 186;
/** Tall enough for a number at the largest text that still has columns. */
const LEAST = 28;
const GAP = 3;
/** Under it a week is columns, a seventh of the screen each; larger text gets rows. */
const MAX_TEXT_SCALE = 1.5;

/** The engine's targets as the app's other parts take them. */
export const macrosOf = (t: engine.EngineTargets): Macros => ({
  kcal: t.kcal,
  protein_g: t.proteinG,
  carb_g: t.carbG,
  fat_g: t.fatG,
});

/**
 * Heights that add up to `room` and follow each macro's share of the calories,
 * each at least `least`: what a short one is given comes from the taller ones.
 */
export function blockHeights(
  m: Macros,
  room: number,
  least: number,
): [protein: number, carbs: number, fat: number] {
  const kcal = [m.protein_g * 4, m.carb_g * 4, m.fat_g * 9];
  const total = kcal.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return [room / 3, room / 3, room / 3];
  const raw = kcal.map((k) => (room * k) / total);
  const short = raw.reduce((sum, h) => sum + Math.max(0, least - h), 0);
  const spare = raw.reduce((sum, h) => sum + Math.max(0, h - least), 0);
  const height = (h: number) => (h < least ? least : spare === 0 ? h : h - ((h - least) / spare) * short);
  return [height(raw[0]!), height(raw[1]!), height(raw[2]!)];
}

interface Day {
  index: number;
  /** "Tuesday, Dec 22, today". */
  name: string;
  isToday: boolean;
  macros: Macros | null;
  /** All of it, for screen readers. */
  label: string;
}

/**
 * A week's daily targets, Monday first, as the content of a card: a column a
 * day, its calories over blocks for protein, carbs and fat sized by their
 * share of them. At large text sizes, a row a day in words.
 */
export function WeekTargets({
  days,
  today,
  dates,
}: {
  /** Seven; null is a day with no target. */
  days: readonly (Macros | null)[];
  /** Which of them is today, 0–6; null when none is. */
  today: number | null;
  /** The days' dates, when it's a week of the calendar: they're then said with the weekday. */
  dates?: readonly string[];
}) {
  const energy = useEnergy();
  const large = useLargeText();
  const dayOf = (macros: Macros | null, index: number): Day => {
    const isToday = index === today;
    const date = dates?.[index];
    const on = date && dateLabel(date, dates?.[today ?? index]).replace(/^\w+, /, '');
    const name = [weekdayName(index + 1), on, isToday ? 'today' : ''].filter(Boolean).join(', ');
    const facts = macros
      ? [
          `${energy.format(macros.kcal)} ${energy.unit}`,
          ...MACROS.map((m) => `${wholeNumber(macros[m.key])} grams ${m.title.toLowerCase()}`),
        ].join(', ')
      : 'No target';
    return { index, name, isToday, macros, label: `${name}: ${facts}` };
  };
  const week = days.map(dayOf);
  if (large) {
    return (
      <View style={[styles.card, styles.rows]}>
        {week.map((d) => (
          <Row key={d.index} day={d} energy={energy} />
        ))}
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <View style={styles.columns}>
        {week.map((d) => (
          <Column key={d.index} day={d} energy={energy} />
        ))}
      </View>
      {days.some((d) => d !== null) ? <Legend /> : null}
    </View>
  );
}

function Row({ day: { name, isToday, macros, label }, energy }: { day: Day; energy: Energy }) {
  return (
    <View accessible accessibilityLabel={label}>
      <AppText variant={isToday ? 'headline' : 'body'}>{name}</AppText>
      <AppText style={styles.digits}>
        {macros ? `${energy.format(macros.kcal)} ${energy.unit}` : 'No target'}
      </AppText>
      {macros ? (
        <AppText variant="subheadline" color="secondaryLabel" style={styles.digits}>
          {MACROS.map((m) => `${wholeNumber(macros[m.key])} g ${m.title.toLowerCase()}`).join(' · ')}
        </AppText>
      ) : null}
    </View>
  );
}

function Column({ day: { index, isToday, macros, label }, energy }: { day: Day; energy: Energy }) {
  const { colors } = useAppTheme();
  const palette = useMacroColors();
  const heights = macros && blockHeights(macros, ROOM, LEAST);
  const bold = isToday ? styles.bold : null;
  return (
    <View accessible accessibilityLabel={label} style={styles.column}>
      <AppText
        variant="caption"
        color={isToday ? 'label' : 'secondaryLabel'}
        maxFontSizeMultiplier={MAX_TEXT_SCALE}
        style={bold}
      >
        {weekdayName(index + 1).slice(0, 1)}
      </AppText>
      <View
        testID={isToday ? 'today-dot' : undefined}
        style={[styles.dot, isToday ? { backgroundColor: colors.label } : null]}
      />
      <Figure style={bold}>{macros ? energy.format(macros.kcal) : ' '}</Figure>
      {macros && heights ? (
        <View style={styles.blocks}>
          {MACROS.map(({ key, color }, i) => {
            const { fill, tint, onFill } = palette[color];
            return (
              <View
                key={key}
                testID={`${color}-${index}`}
                style={[styles.block, { height: heights[i], backgroundColor: isToday ? fill : tint }]}
              >
                <Figure style={[bold, { color: isToday ? onFill : colors.label }]}>
                  {wholeNumber(macros[key])}
                </Figure>
              </View>
            );
          })}
        </View>
      ) : (
        <View style={[styles.block, styles.none, { backgroundColor: colors.groupedBackground }]}>
          <AppText
            variant="caption"
            color="secondaryLabel"
            numberOfLines={2}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={MAX_TEXT_SCALE}
            style={styles.center}
          >
            No target
          </AppText>
        </View>
      )}
    </View>
  );
}

/** A number that has to fit its column. */
function Figure({ children, style }: { children: string; style?: ComponentProps<typeof AppText>['style'] }) {
  return (
    <AppText
      variant="footnote"
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.6}
      maxFontSizeMultiplier={MAX_TEXT_SCALE}
      style={[styles.digits, styles.center, style]}
    >
      {children}
    </AppText>
  );
}

/** What the blocks are, in their order from the top. Every day says it in words. */
function Legend() {
  const palette = useMacroColors();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.legend}>
      {MACROS.map(({ key, title, color }) => (
        <View key={key} style={styles.key}>
          <View style={[styles.swatch, { backgroundColor: palette[color].fill }]} />
          <AppText variant="caption" color="secondaryLabel">
            {title}
          </AppText>
        </View>
      ))}
      <AppText variant="caption" color="secondaryLabel">
        grams
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 12 },
  rows: { gap: 16 },
  columns: { flexDirection: 'row', gap: 5 },
  column: { flex: 1, alignItems: 'center' },
  dot: { width: 4, height: 4, borderRadius: 2, marginTop: 1, marginBottom: 5 },
  blocks: { alignSelf: 'stretch', gap: GAP, marginTop: 5 },
  block: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
    borderRadius: 8,
    borderCurve: 'continuous',
  },
  none: { alignSelf: 'stretch', height: ROOM + GAP * 2, marginTop: 5 },
  digits: { fontVariant: ['tabular-nums'] },
  center: { textAlign: 'center' },
  bold: { fontWeight: '700' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
});
