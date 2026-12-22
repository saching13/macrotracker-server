import {
  BODY_HEIGHT,
  BODY_OUTLINE,
  BODY_REGIONS,
  BODY_WIDTH,
  type BodyShape,
  type BodySide,
  mirrored,
  type MuscleGroup,
} from '@macrotracker/shared/fitness';
import { Fragment } from 'react';
import { label } from './common';
import './progress.css';

/** How a muscle is drawn: `intensity` 0–1 of its tone's color. */
export interface Shade {
  muscle: MuscleGroup;
  intensity: number;
  tone: 'load' | 'fatigued' | 'recovering' | 'fresh';
  /** "6 sets", "Recovering, 64%". */
  text: string;
}

function Shape({ of: s }: { of: BodyShape }) {
  if (s.kind === 'poly') return <polygon points={s.points.map((p) => p.join(',')).join(' ')} />;
  if (s.kind === 'ellipse') return <ellipse cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} />;
  return <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} />;
}

/** The front or back figure, shaded; read out as a sentence. */
export function BodyMap({ side, shades }: { side: BodySide; shades: readonly Shade[] }) {
  const byMuscle = new Map(shades.map((s) => [s.muscle, s]));
  const regions = BODY_REGIONS[side];
  const said = regions.flatMap((r) => {
    const shade = byMuscle.get(r.muscle);
    return shade ? [`${label(r.muscle)} ${shade.text}`] : [];
  });
  return (
    <svg
      viewBox={`0 0 ${BODY_WIDTH} ${BODY_HEIGHT}`}
      role="img"
      aria-label={`${side === 'front' ? 'Front' : 'Back'}: ${said.join(', ') || 'nothing'}.`}
    >
      {BODY_OUTLINE.map((s, i) => (
        <Shape key={i} of={s} />
      ))}
      {regions.map((r) => {
        const shade = byMuscle.get(r.muscle);
        return (
          <g
            key={r.muscle}
            className={shade && `body-${shade.tone}`}
            fillOpacity={shade && 0.35 + 0.65 * Math.max(0, Math.min(1, shade.intensity))}
          >
            <title>{shade ? `${label(r.muscle)}: ${shade.text}` : label(r.muscle)}</title>
            {r.shapes.map((s, i) => (
              <Fragment key={i}>
                <Shape of={s} />
                {!r.center && <Shape of={mirrored(s)} />}
              </Fragment>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
