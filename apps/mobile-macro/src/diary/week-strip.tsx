import { AppText, useAppTheme } from '@macrotracker/native-ui';
import { addDays } from '@macrotracker/shared';
import { useEffect, useMemo, useRef } from 'react';
import {
  FlatList,
  type FlatListInstance,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useDiaryWeek } from '../data/hooks';
import type { DiaryWeekDay } from '../data/types';
import { useReduceMotion } from '../reduce-motion';
import { useMacroColors } from '../ui/macro-colors';
import { shareOf } from './calories';
import type { Energy } from '../ui/energy';
import { dateLabel, wholeNumber } from '../ui/format';
import { mondayOf, weekCount, weekNumber } from './weeks';

const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const RING = 38;
const STROKE = 3;
const RADIUS = (RING - STROKE) / 2 - 0.5;
const ROUND = 2 * Math.PI * RADIUS;
/** A day is a seventh of the screen: larger numbers wouldn't fit, and the title says the day in full. */
const MAX_TEXT_SCALE = 1.5;

/**
 * The week as rings that fill toward each day's calorie target. Swiping goes
 * to the same weekday of another week.
 */
export function WeekStrip({
  date,
  today,
  energy,
  onSelect,
}: {
  date: string;
  today: string;
  energy: Energy;
  onSelect: (date: string) => void;
}) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const list = useRef<FlatListInstance>(null);
  const count = weekCount(today);
  const weeks = useMemo(() => Array.from({ length: count }, (_, i) => i), [count]);
  const week = Math.min(weekNumber(date), count - 1);
  /** The week the strip is at, or moving to. */
  const at = useRef(week);

  useEffect(() => {
    if (at.current === week) return;
    const near = Math.abs(at.current - week) === 1;
    at.current = week;
    list.current?.scrollToIndex({ index: week, animated: near && !reduceMotion });
  }, [week, reduceMotion]);

  const settled = (x: number) => {
    const page = x / width;
    const to = Math.min(count - 1, Math.max(0, Math.round(page)));
    // Between two weeks it's still moving; the end of that comes separately.
    if (Math.abs(page - to) > 0.02 || to === at.current) return;
    at.current = to;
    onSelect(addDays(date, (to - weekNumber(date)) * 7));
  };

  return (
    <FlatList
      // Its pages are as wide as the screen: another width starts it over at the same week.
      key={width}
      ref={list}
      testID="week-strip"
      data={weeks}
      keyExtractor={String}
      extraData={`${date} ${today} ${energy.unit}`}
      renderItem={({ item }) => (
        <Week
          monday={mondayOf(item)}
          width={width}
          date={date}
          today={today}
          energy={energy}
          onSelect={onSelect}
        />
      )}
      getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
      initialScrollIndex={week}
      initialNumToRender={1}
      windowSize={3}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      onMomentumScrollEnd={(e) => settled(e.nativeEvent.contentOffset.x)}
      onScrollEndDrag={(e) => settled(e.nativeEvent.contentOffset.x)}
      style={styles.strip}
    />
  );
}

function Week({
  monday,
  width,
  date,
  today,
  energy,
  onSelect,
}: {
  monday: string;
  width: number;
  date: string;
  today: string;
  energy: Energy;
  onSelect: (date: string) => void;
}) {
  const days = useDiaryWeek(monday);
  return (
    <View style={[styles.week, { width }]}>
      {(days ?? []).map((day, i) => (
        <Day
          key={day.date}
          day={day}
          letter={LETTERS[i]!}
          selected={day.date === date}
          today={today}
          energy={energy}
          onPress={() => onSelect(day.date)}
        />
      ))}
    </View>
  );
}

function Day({
  day,
  letter,
  selected,
  today,
  energy,
  onPress,
}: {
  day: DiaryWeekDay;
  letter: string;
  selected: boolean;
  today: string;
  energy: Energy;
  onPress: () => void;
}) {
  const { colors, hex } = useAppTheme();
  const { calories } = useMacroColors();
  const isToday = day.date === today;
  const share = day.targets ? shareOf(day.totals.kcal, day.targets.kcal) : 0;
  const facts = [
    dateLabel(day.date, today),
    isToday ? 'today' : '',
    day.entries === 0 ? 'nothing logged' : `${energy.format(day.totals.kcal)} ${energy.unit}`,
    day.entries > 0 && day.progress !== null ? `${wholeNumber(day.progress * 100)}% of the target` : '',
  ];
  return (
    <Pressable
      testID={`day-${day.date}`}
      accessibilityRole="button"
      accessibilityLabel={facts.filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.day, pressed ? styles.pressed : null]}
    >
      <AppText
        variant="caption"
        color={selected ? 'label' : 'secondaryLabel'}
        maxFontSizeMultiplier={MAX_TEXT_SCALE}
        style={selected ? styles.bold : null}
      >
        {letter}
      </AppText>
      <View style={styles.ring}>
        <Svg width={RING} height={RING} style={StyleSheet.absoluteFill}>
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={RADIUS}
            fill={selected ? calories.tint : 'none'}
            stroke={hex.fill}
            strokeWidth={STROKE}
          />
          {share > 0 ? (
            <Circle
              testID={`ring-${day.date}`}
              cx={RING / 2}
              cy={RING / 2}
              r={RADIUS}
              fill="none"
              stroke={calories.fill}
              strokeWidth={STROKE}
              strokeLinecap="round"
              strokeDasharray={[ROUND * share, ROUND]}
              transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
            />
          ) : null}
        </Svg>
        <AppText
          variant="subheadline"
          maxFontSizeMultiplier={MAX_TEXT_SCALE}
          style={[
            styles.number,
            selected || isToday ? styles.bold : null,
            {
              color: isToday
                ? calories.text
                : selected || day.entries > 0
                  ? colors.label
                  : colors.secondaryLabel,
            },
          ]}
        >
          {Number(day.date.slice(8))}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // To the edges of the screen, out of the page's margins.
  strip: { marginHorizontal: -16 },
  week: { flexDirection: 'row', paddingHorizontal: 16, minHeight: 60 },
  day: { flex: 1, alignItems: 'center', gap: 5 },
  pressed: { opacity: 0.5 },
  ring: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  number: { fontVariant: ['tabular-nums'] },
  bold: { fontWeight: '700' },
});
