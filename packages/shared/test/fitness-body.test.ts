import { describe, expect, it } from 'vitest';
import {
  BODY_HEIGHT,
  BODY_REGIONS,
  BODY_WIDTH,
  DRAWN,
  mirrored,
  MUSCLE_GROUPS,
} from '../src/fitness/index.js';

describe('the body figures', () => {
  it('draw every muscle except the groups that are not one', () => {
    const missing = MUSCLE_GROUPS.filter((m) => !DRAWN.front.has(m) && !DRAWN.back.has(m));
    expect([...missing].sort()).toEqual(['cardio', 'full_body', 'other']);
  });

  it('stay inside the figure, on both halves', () => {
    for (const region of [...BODY_REGIONS.front, ...BODY_REGIONS.back]) {
      for (const s of region.shapes.flatMap((x) => [x, mirrored(x)])) {
        const xs =
          s.kind === 'poly'
            ? s.points.map((p) => p[0])
            : s.kind === 'ellipse'
              ? [s.cx - s.rx, s.cx + s.rx]
              : [s.x, s.x + s.w];
        const ys =
          s.kind === 'poly'
            ? s.points.map((p) => p[1])
            : s.kind === 'ellipse'
              ? [s.cy - s.ry, s.cy + s.ry]
              : [s.y, s.y + s.h];
        expect(Math.min(...xs, ...ys)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...xs)).toBeLessThanOrEqual(BODY_WIDTH);
        expect(Math.max(...ys)).toBeLessThanOrEqual(BODY_HEIGHT);
      }
    }
  });

  it('are mirrored about the middle', () => {
    expect(mirrored({ kind: 'poly', points: [[10, 5]] })).toEqual({ kind: 'poly', points: [[190, 5]] });
  });
});
