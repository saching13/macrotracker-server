import { colors as dataColors } from '@macrotracker/design-tokens';
import { useAppTheme } from '@macrotracker/native-ui';
import {
  BODY_HEIGHT,
  BODY_OUTLINE,
  BODY_REGIONS,
  BODY_WIDTH,
  type BodyShape,
  type BodySide,
  mirrored,
} from '@macrotracker/shared';
import { Fragment } from 'react';
import { View } from 'react-native';
import Svg, { Ellipse, G, Polygon, Rect } from 'react-native-svg';
import { type Shade, enumLabel } from '../view';

/* The body graph (`packages/shared/src/fitness/body.ts`), shaded by the statistic shown. */

function draw(s: BodyShape, key: string) {
  if (s.kind === 'poly') return <Polygon key={key} points={s.points.map((p) => p.join(',')).join(' ')} />;
  if (s.kind === 'ellipse') return <Ellipse key={key} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} />;
  return <Rect key={key} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} />;
}

export function BodyMap({
  side,
  shades,
  width = 140,
}: {
  side: BodySide;
  shades: readonly Shade[];
  width?: number;
}) {
  const { scheme, hex } = useAppTheme();
  const data = dataColors[scheme];
  const byMuscle = new Map(shades.map((s) => [s.muscle, s]));
  const toneColor = {
    load: data.kcal,
    fatigued: data.danger,
    recovering: data.fat,
    fresh: data.carb,
  } as const;
  const regions = BODY_REGIONS[side];
  const shown = regions.filter((r) => byMuscle.has(r.muscle));
  const label = `${side === 'front' ? 'Front' : 'Back'}: ${
    shown.length
      ? shown.map((r) => `${enumLabel(r.muscle)} ${byMuscle.get(r.muscle)!.text}`).join(', ')
      : 'nothing'
  }`;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label}>
      <Svg
        width={width}
        height={(width * BODY_HEIGHT) / BODY_WIDTH}
        viewBox={`0 0 ${BODY_WIDTH} ${BODY_HEIGHT}`}
      >
        <G fill={hex.fill}>{BODY_OUTLINE.map((s, i) => draw(s, `o${i}`))}</G>
        {regions.map((r) => {
          const shade = byMuscle.get(r.muscle);
          const fill = shade ? toneColor[shade.tone] : hex.fill;
          const opacity = shade ? 0.35 + 0.65 * Math.max(0, Math.min(1, shade.intensity)) : 1;
          return (
            <G key={r.muscle} testID={`${side}-${r.muscle}`} fill={fill} fillOpacity={opacity}>
              {r.shapes.map((s, i) => (
                <Fragment key={i}>
                  {draw(s, `l${i}`)}
                  {r.center ? null : draw(mirrored(s), `r${i}`)}
                </Fragment>
              ))}
            </G>
          );
        })}
      </Svg>
    </View>
  );
}
