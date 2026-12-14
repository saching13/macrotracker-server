import { typography } from '@macrotracker/design-tokens';
import { useState } from 'react';
import { type LayoutChangeEvent, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Rect } from 'react-native-svg';
import { useTheme } from '../../theme';
import type { MeasureChart as Chart } from '../measures';

/**
 * A measurement over time: the line by date (spaced by days, not by entry),
 * its newest point marked, and the goal range drawn as a band behind it.
 */
export function MeasureChart({
  chart,
  height = 160,
  width: given,
}: {
  chart: Chart;
  height?: number;
  /** Tests pass a width; on the phone it's the container's. */
  width?: number;
}) {
  const { colors } = useTheme();
  const [measured, setMeasured] = useState(0);
  const width = given ?? measured;
  const onLayout = (e: LayoutChangeEvent) => setMeasured(Math.round(e.nativeEvent.layout.width));
  const { points, domain, goal } = chart;
  const pad = 6;
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  const first = points[0] ? day(points[0].date) : 0;
  const span = points.length > 1 ? day(points.at(-1)!.date) - first : 0;
  const x = (d: string) => (span === 0 ? width / 2 : pad + ((day(d) - first) / span) * (width - 2 * pad));
  const y = (v: number) =>
    domain ? height - pad - ((v - domain.min) / (domain.max - domain.min)) * (height - 2 * pad) : height / 2;
  const band =
    goal && domain
      ? {
          top: y(goal.max ?? domain.max),
          bottom: y(goal.min ?? domain.min),
        }
      : null;
  const last = points.at(-1);
  return (
    <View
      onLayout={onLayout}
      style={{ height }}
      accessible
      accessibilityLabel={`${chart.metric.label} chart: ${points.length === 1 ? '1 measurement' : `${points.length} measurements`} in range${goal ? ', goal range shown' : ''}`}
    >
      {width > 0 && points.length > 0 ? (
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Svg width={width} height={height} testID="measure-chart">
            {band ? (
              <Rect
                testID="goal-band"
                x={0}
                y={Math.min(band.top, band.bottom)}
                width={width}
                height={Math.abs(band.bottom - band.top)}
                fill={colors.carb}
                opacity={0.15}
              />
            ) : null}
            <Line
              x1={0}
              x2={width}
              y1={height - 0.5}
              y2={height - 0.5}
              stroke={colors.separator}
              strokeWidth={1}
            />
            {points.length > 1 ? (
              <Polyline
                points={points.map((p) => `${x(p.date)},${y(p.value)}`).join(' ')}
                fill="none"
                stroke={colors.kcal}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : null}
            {last ? (
              <Circle cx={x(last.date)} cy={y(last.value)} r={4} fill={colors.kcal} testID="chart-last" />
            ) : null}
          </Svg>
        </View>
      ) : null}
      {points.length === 0 ? (
        <Text
          style={[
            typography.footnote,
            { color: colors.secondaryLabel, textAlign: 'center', marginTop: height / 2 - 10 },
          ]}
        >
          Nothing in this range.
        </Text>
      ) : null}
    </View>
  );
}
