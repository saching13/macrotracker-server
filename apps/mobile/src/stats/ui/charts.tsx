import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { useState } from 'react';
import { type LayoutChangeEvent, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Rect } from 'react-native-svg';
import { useTheme } from '../../theme';
import { enumLabel } from '../view';

/*
 * Small charts drawn with react-native-svg. victory-native (the plan's pick)
 * needs a newer @shopify/react-native-skia than Expo SDK 58 ships, so these
 * are our own: a bar chart, a line chart and horizontal bars, which is all the
 * statistics screens draw.
 */

/** The width a chart gets from its container (or `width` when given, as tests do). */
function useWidth(given?: number): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(given ?? 0);
  return [given ?? w, (e) => setW(Math.round(e.nativeEvent.layout.width))];
}

export interface ChartBar {
  key: string;
  label: string;
  value: number;
  text: string;
}

/**
 * Vertical bars, oldest first; tapping a bar reads out its value (the newest
 * is selected at first). The first, middle and last labels go under the axis.
 * For screen readers the chart is its name and the selected bar, then each
 * bar as its own button ("Nov 30: 2 h").
 */
export function BarChart({
  bars,
  height = 140,
  color,
  width: given,
  label,
}: {
  bars: readonly ChartBar[];
  height?: number;
  color?: string;
  width?: number;
  /** What the chart shows, for screen readers ("Duration per week"). */
  label: string;
}) {
  const { colors } = useTheme();
  const [width, onLayout] = useWidth(given);
  const [picked, setPicked] = useState<string | null>(null);
  const fill = color ?? colors.kcal;
  const selected = bars.find((b) => b.key === picked) ?? bars.at(-1) ?? null;
  const max = Math.max(0, ...bars.map((b) => b.value));
  const n = Math.max(1, bars.length);
  const slot = width / n;
  const gap = Math.min(6, slot * 0.25);
  const ticks =
    bars.length > 2 ? [0, Math.floor((bars.length - 1) / 2), bars.length - 1] : bars.map((_, i) => i);
  return (
    <View onLayout={onLayout}>
      <Text
        style={[typography.footnote, { color: colors.secondaryLabel }]}
        testID="bar-selected"
        accessibilityLabel={`${label}. ${selected ? `${selected.label}: ${selected.text}` : 'No data'}`}
      >
        {selected ? `${selected.label} · ${selected.text}` : ' '}
      </Text>
      <View style={{ height, marginTop: space.s }}>
        {width > 0 ? (
          <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Svg width={width} height={height}>
              <Line
                x1={0}
                x2={width}
                y1={height - 0.5}
                y2={height - 0.5}
                stroke={colors.separator}
                strokeWidth={1}
              />
              {bars.map((b, i) => {
                const h = max > 0 ? Math.max(b.value > 0 ? 2 : 0, (b.value / max) * (height - 4)) : 0;
                return (
                  <Rect
                    key={b.key}
                    testID={`bar-${b.key}`}
                    x={i * slot + gap / 2}
                    y={height - h}
                    width={Math.max(1, slot - gap)}
                    height={h}
                    rx={Math.min(4, (slot - gap) / 2)}
                    fill={fill}
                    opacity={selected?.key === b.key ? 1 : 0.55}
                  />
                );
              })}
            </Svg>
          </View>
        ) : null}
        <View style={StyleSheet.absoluteFill}>
          <View style={styles.hits}>
            {bars.map((b) => (
              <Pressable
                key={b.key}
                testID={`bar-hit-${b.key}`}
                accessibilityRole="button"
                accessibilityLabel={`${b.label}: ${b.text}`}
                accessibilityState={{ selected: selected?.key === b.key }}
                onPress={() => setPicked(b.key)}
                style={styles.hit}
              />
            ))}
          </View>
        </View>
      </View>
      <View style={styles.ticks} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {ticks.map((i) => (
          <Text key={bars[i]!.key} style={[typography.caption, { color: colors.secondaryLabel }]}>
            {bars[i]!.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

export interface ChartPointView {
  key: string;
  value: number;
}

/** A small line chart of a series, oldest first, its last point marked. */
export function LineChart({
  points,
  height = 56,
  color,
  width: given,
}: {
  points: readonly ChartPointView[];
  height?: number;
  color?: string;
  width?: number;
}) {
  const { colors } = useTheme();
  const [width, onLayout] = useWidth(given);
  const stroke = color ?? colors.kcal;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = 4;
  const x = (i: number) =>
    points.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (points.length - 1);
  const y = (v: number) =>
    hi === lo ? height / 2 : height - pad - ((v - lo) / (hi - lo)) * (height - 2 * pad);
  const last = points.length - 1;
  return (
    <View onLayout={onLayout} style={{ height }} importantForAccessibility="no-hide-descendants">
      {width > 0 && points.length > 0 ? (
        <Svg width={width} height={height} testID="line-chart">
          {points.length > 1 ? (
            <Polyline
              points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}
              fill="none"
              stroke={stroke}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ) : null}
          <Circle cx={x(last)} cy={y(points[last]!.value)} r={3.5} fill={stroke} testID="line-last" />
        </Svg>
      ) : null}
    </View>
  );
}

/** A labeled horizontal bar (0–1), with an optional second, fainter bar under it (the previous period). */
export function HBar({
  label,
  fraction,
  previous,
  text,
  color,
}: {
  label: string;
  fraction: number;
  previous?: number;
  text: string;
  color?: string;
}) {
  const { colors } = useTheme();
  const fill = color ?? colors.kcal;
  const pct = (f: number) => `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%` as const;
  return (
    <View style={styles.hbar} accessible accessibilityLabel={`${label}: ${text}`}>
      <View style={styles.hbarHead}>
        <Text style={[typography.body, { color: colors.label, flex: 1 }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[typography.footnote, { color: colors.secondaryLabel, fontVariant: ['tabular-nums'] }]}>
          {text}
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: colors.tertiaryFill }]}>
        <View testID="hbar-fill" style={[styles.fill, { width: pct(fraction), backgroundColor: fill }]} />
      </View>
      {previous !== undefined ? (
        <View style={[styles.track, styles.thin, { backgroundColor: colors.tertiaryFill }]}>
          <View style={[styles.fill, { width: pct(previous), backgroundColor: colors.secondaryLabel }]} />
        </View>
      ) : null}
    </View>
  );
}

/** A segmented control (Duration / Volume / Reps). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  name,
  labels,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  name: string;
  labels?: Partial<Record<T, string>>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: colors.tertiaryFill }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o === value;
        const text = labels?.[o] ?? enumLabel(o);
        return (
          <Pressable
            key={o}
            accessibilityRole="radio"
            accessibilityLabel={`${name}: ${text}`}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o)}
            style={[styles.segment, on && { backgroundColor: colors.secondaryGroupedBackground }]}
          >
            <Text style={[typography.footnote, { color: colors.label, fontWeight: on ? '600' : '400' }]}>
              {text}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A row of chips to filter by (with "All"). */
export function FilterChips<T extends string>({
  values,
  value,
  onChange,
  name,
}: {
  values: readonly T[];
  value: T | null;
  onChange: (v: T | null) => void;
  name: string;
}) {
  const { colors } = useTheme();
  const chip = (v: T | null) => {
    const on = v === value;
    const text = v === null ? `All ${name.toLowerCase()}` : enumLabel(v);
    return (
      <Pressable
        key={v ?? '_all'}
        accessibilityRole="radio"
        accessibilityLabel={`${name}: ${text}`}
        accessibilityState={{ selected: on }}
        onPress={() => onChange(v)}
        style={[styles.chip, { backgroundColor: on ? colors.label : colors.fill }]}
      >
        <Text style={[typography.footnote, { color: on ? colors.secondaryGroupedBackground : colors.label }]}>
          {text}
        </Text>
      </Pressable>
    );
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {chip(null)}
      {values.map(chip)}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  ticks: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
  hits: { flex: 1, flexDirection: 'row' },
  hit: { flex: 1 },
  hbar: { paddingVertical: space.s, gap: space.xs },
  hbarHead: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  track: { height: 8, borderRadius: radius.pill, overflow: 'hidden' },
  thin: { height: 4 },
  fill: { height: '100%', borderRadius: radius.pill },
  segmented: { flexDirection: 'row', borderRadius: radius.control, padding: 2 },
  segment: {
    flex: 1,
    minHeight: layout.minTouch - 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control - 2,
  },
  chips: { gap: space.s, paddingVertical: space.xs },
  chip: {
    minHeight: layout.minTouch - 12,
    paddingHorizontal: space.m,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
});
