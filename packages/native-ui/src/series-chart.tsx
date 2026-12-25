import { useMemo, useState } from 'react';
import { type GestureResponderEvent, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { useSidewaysDrag } from './chart-touch.ts';
import { useWidth } from './charts.tsx';
import { useLargeText } from './list.tsx';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

export interface ChartSeries {
  key: string;
  label: string;
  /** Bars from 0, a line, a dashed line that's level across each slot, or dots. */
  kind: 'bars' | 'line' | 'steps' | 'dots';
  /** One for each slot; null where there's none. */
  values: readonly (number | null)[];
  color?: string;
  /** What to say for a slot, one without a value too. */
  text: (slot: number) => string;
}

export interface ChartAxis {
  text: (value: number) => string;
  /** The smallest step between two lines of the scale, so no two read the same. */
  minStep?: number;
}

/** Room around what's drawn, for the marks at the edges. */
const PAD = 8;
const MAX_BAR = 24;
/** The axis text's largest scale. */
const AXIS_SCALE = 1.6;
const DASH = '6 4';

/** 1, 2, 2.5 or 5 times a power of ten: the first that isn't less. */
function roundStep(least: number): number {
  const power = 10 ** Math.floor(Math.log10(least));
  // A little under: a division can come out slightly more than a round number.
  return ([1, 2, 2.5, 5].find((n) => n * power >= least * 0.999) ?? 10) * power;
}

function scaleTicks(lo: number, hi: number, minStep: number): number[] {
  const step = Math.max(minStep, roundStep((hi - lo) / 4));
  const ticks: number[] = [];
  for (let n = Math.ceil(lo / step - 1e-9); n * step <= hi + step * 1e-9; n++) {
    ticks.push(Number((n * step).toPrecision(12)));
  }
  return ticks;
}

const at = (n: number) => Math.round(n * 100) / 100;

function barsPath(values: ChartSeries['values'], slot: number, y: (v: number) => number): string {
  const w = Math.min(MAX_BAR, Math.max(1, slot - Math.min(2, slot * 0.25)));
  const base = y(0);
  let d = '';
  values.forEach((v, i) => {
    if (v === null || v <= 0) return;
    const h = Math.max(1, base - y(v));
    const r = Math.min(4, w / 2, h);
    const x = PAD + (i + 0.5) * slot - w / 2;
    d += `M${at(x)},${at(base)}V${at(base - h + r)}a${at(r)},${at(r)} 0 0 1 ${at(r)},${at(-r)}`;
    d += `H${at(x + w - r)}a${at(r)},${at(r)} 0 0 1 ${at(r)},${at(r)}V${at(base)}Z`;
  });
  return d;
}

function linePath(values: ChartSeries['values'], slot: number, y: (v: number) => number): string {
  let d = '';
  values.forEach((v, i) => {
    if (v === null) return;
    const starts = (values[i - 1] ?? null) === null;
    d += `${starts ? 'M' : 'L'}${at(PAD + (i + 0.5) * slot)},${at(y(v))}`;
    // One on its own: a line of no length is a round dot.
    if (starts && (values[i + 1] ?? null) === null) d += 'h0.01';
  });
  return d;
}

/** One level piece for each run of equal values. */
function stepsPath(values: ChartSeries['values'], slot: number, y: (v: number) => number): string {
  let d = '';
  values.forEach((v, i) => {
    if (v === null) return;
    if ((values[i - 1] ?? null) !== v) d += `M${at(PAD + i * slot)},${at(y(v))}`;
    if ((values[i + 1] ?? null) !== v) d += `H${at(PAD + (i + 1) * slot)}`;
  });
  return d;
}

const dotRadius = (slot: number) => Math.max(1, Math.min(2.5, slot * 0.6));
function dotsPath(values: ChartSeries['values'], slot: number, y: (v: number) => number): string {
  const r = at(dotRadius(slot));
  let d = '';
  values.forEach((v, i) => {
    if (v === null) return;
    d += `M${at(PAD + (i + 0.5) * slot - r)},${at(y(v))}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`;
  });
  return d;
}

const PATHS = { bars: barsPath, line: linePath, steps: stepsPath, dots: dotsPath };
/** Bars are behind, then dots, then lines. */
const ORDER = { bars: 0, dots: 1, steps: 2, line: 3 };

/**
 * Bars, lines and dots over the same slots (days, weeks), on one scale. Above
 * it are one slot's values, which are the key too: the slot touched or dragged
 * to, sideways. A vertical drag scrolls the page. Each series is one shape,
 * however many slots there are. Screen readers get one element, which steps
 * through the slots. Keep `slots`, `series` and `axis` the same object while
 * nothing in them changes.
 */
export function SeriesChart({
  label,
  slots,
  slotText,
  endText = slotText,
  series,
  axis,
  initialSlot,
  height = 160,
  width: given,
  testID,
}: {
  /** What the chart shows, for screen readers. */
  label: string;
  /** A key for each, oldest first. */
  slots: readonly string[];
  /** What a slot is called. */
  slotText: (slot: number) => string;
  /** The same under the chart's two ends, when it should be shorter. */
  endText?: (slot: number) => string;
  series: readonly ChartSeries[];
  /** Lines at round values. */
  axis?: ChartAxis;
  /** The slot read out at first; the newest when left out. */
  initialSlot?: number;
  height?: number;
  width?: number;
  testID?: string;
}) {
  const { hex } = useAppTheme();
  const stacked = useLargeText();
  const textScale = Math.min(AXIS_SCALE, useWindowDimensions().fontScale);
  const [width, onLayout] = useWidth(given);
  const [picked, setPicked] = useState<string | null>(null);

  const count = slots.length;
  const shapes = useMemo(() => {
    const hasBars = series.some((s) => s.kind === 'bars');
    let [lo, hi] = hasBars ? [0, 0] : [Infinity, -Infinity];
    for (const s of series) {
      for (const v of s.values) {
        if (v === null) continue;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    const some = Number.isFinite(lo) && (hi > lo || !hasBars);
    if (some && hi === lo) [lo, hi] = [lo - 1, hi + 1];
    const y = (v: number) =>
      some ? height - PAD - ((v - lo) / (hi - lo)) * (height - 2 * PAD) : height - PAD;
    const ticks =
      axis && some
        ? scaleTicks(lo, hi, axis.minStep ?? 0).map((v) => ({ y: at(y(v)), text: axis.text(v) }))
        : [];
    const longest = Math.max(0, ...ticks.map((t) => t.text.length));
    const axisWidth = longest === 0 ? 0 : Math.ceil(longest * 7 * textScale) + 8;
    const plot = Math.max(0, width - axisWidth);
    const slot = count === 0 ? 0 : Math.max(0, plot - 2 * PAD) / count;
    return {
      hasBars,
      y,
      ticks,
      axisWidth,
      plot,
      slot,
      paths:
        plot === 0
          ? []
          : [...series]
              .sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
              .map((s) => ({ ...s, d: PATHS[s.kind](s.values, slot, y) }))
              .filter((s) => s.d !== ''),
    };
  }, [series, count, axis, width, height, textScale]);
  const { slot, plot, y } = shapes;

  const first = Math.max(0, Math.min(count - 1, initialSlot ?? count - 1));
  const pickedAt = picked === null ? -1 : slots.indexOf(picked);
  const selected = pickedAt === -1 ? first : pickedAt;
  const spoken = (i: number) => `${slotText(i)}: ${series.map((s) => `${s.label} ${s.text(i)}`).join(', ')}`;

  const pickAt = (i: number) => {
    const key = slots[Math.max(0, Math.min(count - 1, i))];
    if (key !== undefined) setPicked(key);
  };
  const pick = (e: GestureResponderEvent) => {
    if (slot > 0) pickAt(Math.floor((e.nativeEvent.locationX - PAD) / slot));
  };
  const drag = useSidewaysDrag(pick);

  const colorOf = (s: ChartSeries) =>
    s.color ?? (s.kind === 'steps' || s.kind === 'dots' ? hex.secondaryLabel : hex.tint);
  const x = at(PAD + (selected + 0.5) * slot);
  const surface = hex.secondaryGroupedBackground;
  return (
    <View
      testID={testID}
      onLayout={onLayout}
      accessible
      accessibilityLabel={`${label}. ${count === 0 ? 'No data' : spoken(first)}`}
      {...(count === 0
        ? { accessibilityRole: 'image' as const }
        : {
            accessibilityRole: 'adjustable' as const,
            // Until a slot is picked, the label says it all.
            accessibilityValue: pickedAt === -1 ? undefined : { text: spoken(selected) },
            accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
            onAccessibilityAction: (e) =>
              pickAt(selected + (e.nativeEvent.actionName === 'increment' ? 1 : -1)),
          })}
      {...drag}
    >
      {/* Touches are measured from the view they land on, so only the plot and this view take them. */}
      <View pointerEvents="none">
        <AppText variant="footnote" color="secondaryLabel" testID="series-selected">
          {count === 0 ? ' ' : slotText(selected)}
        </AppText>
        <View testID="series-values" style={[styles.values, stacked ? styles.stacked : styles.row]}>
          {count === 0
            ? null
            : series.map((s) => (
                <View key={s.key} testID={`series-value-${s.key}`} style={stacked ? null : styles.value}>
                  <View style={styles.key}>
                    <Mark kind={s.kind} color={colorOf(s)} />
                    <AppText variant="caption" color="secondaryLabel" style={styles.name}>
                      {s.label}
                    </AppText>
                  </View>
                  <AppText variant="subheadline" style={styles.figures}>
                    {s.text(selected)}
                  </AppText>
                </View>
              ))}
        </View>
      </View>
      <View style={{ height, marginTop: 8 }}>
        <Pressable testID="series-plot" accessible={false} onPress={pick} style={{ width: plot, height }}>
          {plot > 0 && count > 0 ? (
            <View pointerEvents="none">
              <Svg width={plot} height={height}>
                {shapes.ticks.map((t) => (
                  <Line
                    key={t.text}
                    x1={0}
                    x2={plot}
                    y1={t.y}
                    y2={t.y}
                    stroke={hex.separator}
                    strokeWidth={StyleSheet.hairlineWidth}
                  />
                ))}
                <Line x1={x} x2={x} y1={0} y2={height} stroke={hex.secondaryLabel} strokeWidth={1} />
                {shapes.paths.map((s) => {
                  if (s.kind === 'bars' || s.kind === 'dots') {
                    return <Path key={s.key} testID={`series-${s.key}`} d={s.d} fill={colorOf(s)} />;
                  }
                  const line = { d: s.d, fill: 'none', strokeLinejoin: 'round' } as const;
                  return [
                    // An edge in the card's color, so a line can be seen over the bars.
                    shapes.hasBars ? (
                      <Path key={`${s.key}-edge`} {...line} stroke={surface} strokeWidth={4} />
                    ) : null,
                    <Path
                      key={s.key}
                      testID={`series-${s.key}`}
                      {...line}
                      stroke={colorOf(s)}
                      strokeWidth={2}
                      strokeLinecap={s.kind === 'line' ? 'round' : 'butt'}
                      strokeDasharray={s.kind === 'steps' ? DASH : undefined}
                    />,
                  ];
                })}
                {series.map((s) => {
                  const v = s.values[selected] ?? null;
                  return v === null || s.kind === 'bars' || s.kind === 'steps' ? null : (
                    <Circle
                      key={s.key}
                      cx={x}
                      cy={at(y(v))}
                      r={5}
                      fill={colorOf(s)}
                      stroke={surface}
                      strokeWidth={2}
                    />
                  );
                })}
              </Svg>
            </View>
          ) : null}
        </Pressable>
        <View pointerEvents="none" style={[styles.axis, { width: shapes.axisWidth }]}>
          {shapes.ticks.map((t) => (
            <AppText
              key={t.text}
              variant="caption"
              color="secondaryLabel"
              numberOfLines={1}
              maxFontSizeMultiplier={AXIS_SCALE}
              style={[styles.tick, styles.figures, { top: t.y - 8 * textScale }]}
            >
              {t.text}
            </AppText>
          ))}
        </View>
      </View>
      <View pointerEvents="none" style={[styles.ends, { width: plot }]}>
        {(count > 1 ? [0, count - 1] : count === 1 ? [0] : []).map((i) => (
          <AppText key={i} variant="caption" color="secondaryLabel" maxFontSizeMultiplier={AXIS_SCALE}>
            {endText(i)}
          </AppText>
        ))}
      </View>
    </View>
  );
}

/** A small picture of how a series is drawn, beside its name. */
function Mark({ kind, color }: { kind: ChartSeries['kind']; color: string }) {
  if (kind === 'bars') return <View style={[styles.bar, { backgroundColor: color }]} />;
  if (kind === 'dots') return <View style={[styles.dot, { backgroundColor: color }]} />;
  if (kind === 'line') return <View style={[styles.line, { backgroundColor: color }]} />;
  return (
    <View style={styles.dashes}>
      <View style={[styles.dash, { backgroundColor: color }]} />
      <View style={[styles.dash, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  values: { marginTop: 4, columnGap: 12, rowGap: 4 },
  row: { flexDirection: 'row' },
  stacked: { flexDirection: 'column' },
  value: { flex: 1 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { flexShrink: 1 },
  figures: { fontVariant: ['tabular-nums'] },
  bar: { width: 8, height: 10, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  line: { width: 14, height: 2, borderRadius: 1 },
  dashes: { flexDirection: 'row', gap: 3 },
  dash: { width: 6, height: 2 },
  axis: { position: 'absolute', top: 0, bottom: 0, right: 0 },
  tick: { position: 'absolute', right: 0 },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
});
