import { useRef, useState } from 'react';
import { type GestureResponderEvent, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { useWidth } from './charts.tsx';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

export interface TimePoint {
  /** A local date, YYYY-MM-DD. */
  date: string;
  value: number;
}

/** Room for the marks at the edges. */
const PAD = 6;
/** How far a finger goes before it counts as dragging. */
const DRAG = 4;

/** Whole days, whatever the clock does in between. */
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

const byDate = (points: readonly TimePoint[]) =>
  points
    .filter((p) => Number.isFinite(p.value) && Number.isFinite(dayNumber(p.date)))
    .sort((a, b) => dayNumber(a.date) - dayNumber(b.date));

/**
 * A line over time, with dots for single readings, spaced by date. The line
 * above it reads out one date: the newest, until a touch or a sideways drag
 * picks the one nearest to it. A vertical drag scrolls the page. Screen
 * readers get one element, which steps through the dates.
 */
export function TimeChart({
  line,
  dots = [],
  label,
  valueText,
  dateText,
  height = 160,
  width: given,
  color,
}: {
  line: readonly TimePoint[];
  dots?: readonly TimePoint[];
  /** What the chart shows, for screen readers ("Weight trend"). */
  label: string;
  /** What to say for a date, which may have a point on the line, a dot, or both. */
  valueText: (p: { date: string; line: number | null; dot: number | null }) => string;
  dateText: (date: string) => string;
  height?: number;
  width?: number;
  color?: string;
}) {
  const { hex } = useAppTheme();
  const [width, onLayout] = useWidth(given);
  const [picked, setPicked] = useState<string | null>(null);
  const start = useRef({ x: 0, y: 0 });

  const path = byDate(line);
  const marks = byDate(dots);
  const all = byDate([...path, ...marks]);
  const dates = [...new Set(all.map((p) => p.date))];
  const values = all.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const first = dates.length ? dayNumber(dates[0]!) : 0;
  const days = dates.length ? dayNumber(dates.at(-1)!) - first : 0;
  const x = (date: string) =>
    days === 0 ? width / 2 : PAD + ((dayNumber(date) - first) / days) * (width - 2 * PAD);
  const y = (v: number) =>
    hi === lo ? height / 2 : height - PAD - ((v - lo) / (hi - lo)) * (height - 2 * PAD);

  const newest = dates.at(-1);
  const at = picked !== null && dates.includes(picked) ? picked : newest;
  const on = (points: readonly TimePoint[], date: string) =>
    points.find((p) => p.date === date)?.value ?? null;
  const words = (date: string) => valueText({ date, line: on(path, date), dot: on(marks, date) });
  const spoken = (date: string) => `${dateText(date)}: ${words(date)}`;

  const pick = (e: GestureResponderEvent) => {
    const touched = e.nativeEvent.locationX;
    let nearest = newest;
    for (const d of dates) {
      if (Math.abs(x(d) - touched) < Math.abs(x(nearest!) - touched)) nearest = d;
    }
    if (nearest !== undefined) setPicked(nearest);
  };
  const step = (by: 1 | -1) => {
    const next = at === undefined ? undefined : dates[dates.indexOf(at) + by];
    if (next !== undefined) setPicked(next);
  };

  const stroke = color ?? hex.tint;
  const selected = at === undefined ? null : { x: x(at), line: on(path, at), dot: on(marks, at) };
  return (
    <View
      onLayout={onLayout}
      accessible
      accessibilityLabel={`${label}. ${newest === undefined ? 'No data' : spoken(newest)}`}
      {...(newest === undefined
        ? { accessibilityRole: 'image' as const }
        : {
            accessibilityRole: 'adjustable' as const,
            // Until a date is picked, the label says it all.
            accessibilityValue: picked !== null && at !== undefined ? { text: spoken(at) } : undefined,
            accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
            onAccessibilityAction: (e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1),
          })}
      onStartShouldSetResponderCapture={(e) => {
        start.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        return false;
      }}
      // A sideways drag is taken over from the press below; any other goes to the page.
      onMoveShouldSetResponder={(e) => {
        const dx = Math.abs(e.nativeEvent.pageX - start.current.x);
        return dx > DRAG && dx > Math.abs(e.nativeEvent.pageY - start.current.y);
      }}
      onResponderGrant={(e) => {
        pick(e);
        // React Native then keeps the page from scrolling until the finger lifts.
        return true;
      }}
      onResponderMove={pick}
      onResponderTerminationRequest={() => false}
    >
      <AppText variant="footnote" color="secondaryLabel" testID="time-selected">
        {at === undefined ? ' ' : `${dateText(at)} · ${words(at)}`}
      </AppText>
      <Pressable testID="time-chart" accessible={false} onPress={pick} style={[styles.chart, { height }]}>
        {width > 0 && selected ? (
          // Touches are measured from the view they land on, so none may land on a shape.
          <View pointerEvents="none">
            <Svg width={width} height={height}>
              <Line
                x1={selected.x}
                x2={selected.x}
                y1={0}
                y2={height}
                stroke={hex.separator}
                strokeWidth={1}
              />
              {marks.map((p, i) => (
                <Circle key={i} cx={x(p.date)} cy={y(p.value)} r={2.5} fill={hex.secondaryLabel} />
              ))}
              {path.length > 1 ? (
                <Polyline
                  testID="time-line"
                  points={path.map((p) => `${x(p.date)},${y(p.value)}`).join(' ')}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
              ) : null}
              {selected.dot !== null ? (
                <Circle cx={selected.x} cy={y(selected.dot)} r={4} fill={hex.secondaryLabel} />
              ) : null}
              {selected.line !== null ? (
                <Circle cx={selected.x} cy={y(selected.line)} r={4} fill={stroke} />
              ) : null}
            </Svg>
          </View>
        ) : null}
      </Pressable>
      <View style={styles.ends}>
        {(dates.length > 1 ? [dates[0]!, dates.at(-1)!] : dates).map((d) => (
          <AppText key={d} variant="caption" color="secondaryLabel" maxFontSizeMultiplier={1.6}>
            {dateText(d)}
          </AppText>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { marginTop: 8 },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
});
