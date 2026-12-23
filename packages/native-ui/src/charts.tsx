import { useState } from 'react';
import { type LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Rect } from 'react-native-svg';
import { useLargeText } from './list.tsx';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

/* Small charts drawn with react-native-svg: bars, a line, and horizontal bars. */

/** The width a chart gets from its container (or `width` when given, as tests do). */
export function useWidth(given?: number): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(given ?? 0);
  return [given ?? w, (e) => setW(Math.round(e.nativeEvent.layout.width))];
}

export interface ChartBar {
  key: string;
  label: string;
  value: number;
  text: string;
  /** A line across the bar at this value; say it in `text` too. */
  target?: number;
}

/**
 * Vertical bars, oldest first; tapping a bar reads out its value (at first
 * `initialKey`'s, or the newest's). The first, middle and last labels go under the axis.
 * For screen readers the chart is its name and the selected bar, then each
 * bar as its own button ("Nov 30: 2 h").
 */
export function BarChart({
  bars,
  height = 140,
  color,
  width: given,
  label,
  initialKey,
  showSelected = true,
}: {
  bars: readonly ChartBar[];
  height?: number;
  color?: string;
  width?: number;
  /** What the chart shows, for screen readers ("Duration per week"). */
  label: string;
  /** The bar selected at first. */
  initialKey?: string;
  /** False leaves out the line above the bars with the selected one's value. */
  showSelected?: boolean;
}) {
  const { hex } = useAppTheme();
  const [width, onLayout] = useWidth(given);
  const [picked, setPicked] = useState<string | null>(null);
  const fill = color ?? hex.tint;
  const selected =
    bars.find((b) => b.key === picked) ?? bars.find((b) => b.key === initialKey) ?? bars.at(-1) ?? null;
  const spoken = `${label}. ${selected ? `${selected.label}: ${selected.text}` : 'No data'}`;
  const max = Math.max(0, ...bars.flatMap((b) => [b.value, b.target ?? 0]));
  const n = Math.max(1, bars.length);
  const slot = width / n;
  const gap = Math.min(6, slot * 0.25);
  const ticks =
    bars.length > 2 ? [0, Math.floor((bars.length - 1) / 2), bars.length - 1] : bars.map((_, i) => i);
  return (
    <View onLayout={onLayout}>
      {showSelected ? (
        <AppText variant="footnote" color="secondaryLabel" testID="bar-selected" accessibilityLabel={spoken}>
          {selected ? `${selected.label} · ${selected.text}` : ' '}
        </AppText>
      ) : null}
      <View style={{ height, marginTop: showSelected ? 8 : 0 }}>
        {showSelected ? null : (
          // The chart's name, which the line above says otherwise.
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={spoken}
            style={StyleSheet.absoluteFill}
          />
        )}
        {width > 0 ? (
          <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Svg width={width} height={height}>
              <Line
                x1={0}
                x2={width}
                y1={height - 0.5}
                y2={height - 0.5}
                stroke={hex.separator}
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
              {bars.map((b, i) => {
                if (b.target === undefined) return null;
                const y =
                  max > 0 ? Math.min(height - 1, height - (b.target / max) * (height - 4)) : height - 1;
                return (
                  <Line
                    key={b.key}
                    testID={`bar-target-${b.key}`}
                    x1={i * slot + gap / 4}
                    x2={(i + 1) * slot - gap / 4}
                    y1={y}
                    y2={y}
                    stroke={hex.label}
                    strokeWidth={2}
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
          <AppText key={bars[i]!.key} variant="caption" color="secondaryLabel" maxFontSizeMultiplier={1.6}>
            {bars[i]!.label}
          </AppText>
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
  const { hex } = useAppTheme();
  const [width, onLayout] = useWidth(given);
  const stroke = color ?? hex.tint;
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
  const { colors, hex } = useAppTheme();
  const stacked = useLargeText();
  const fill = color ?? hex.tint;
  const pct = (f: number) => `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%` as const;
  return (
    <View style={styles.hbar} accessible accessibilityLabel={`${label}: ${text}`}>
      <View style={stacked ? null : styles.hbarHead}>
        <AppText style={stacked ? null : styles.hbarLabel}>{label}</AppText>
        <AppText variant="footnote" color="secondaryLabel" style={styles.numbers}>
          {text}
        </AppText>
      </View>
      <View style={[styles.track, { backgroundColor: colors.fill }]}>
        <View testID="hbar-fill" style={[styles.fill, { width: pct(fraction), backgroundColor: fill }]} />
      </View>
      {previous !== undefined ? (
        <View style={[styles.track, styles.thin, { backgroundColor: colors.fill }]}>
          <View style={[styles.fill, { width: pct(previous), backgroundColor: colors.secondaryLabel }]} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ticks: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  hits: { flex: 1, flexDirection: 'row' },
  hit: { flex: 1 },
  hbar: { paddingVertical: 8, gap: 4 },
  hbarHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hbarLabel: { flex: 1 },
  numbers: { fontVariant: ['tabular-nums'] },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  thin: { height: 4 },
  fill: { height: '100%', borderRadius: 4 },
});
