import type { MuscleGroup } from './enums.js';

/*
 * The body graph's shapes: a front and a back figure, one shape (mirrored left
 * and right) per muscle group in our enum. The web and mobile apps draw them,
 * shaded by the statistic shown.
 *
 * The art is original: simple geometric shapes drawn for this app on a
 * 200 × 380 grid, not traced or copied from Hevy, openGym or any other body
 * chart. Muscles a figure can't show (cardio, full body, other) are listed
 * next to it instead.
 */

export const BODY_WIDTH = 200;
export const BODY_HEIGHT = 380;

export type BodySide = 'front' | 'back';

export type BodyShape =
  | { kind: 'poly'; points: [number, number][] }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; r: number };

const poly = (...points: [number, number][]): BodyShape => ({ kind: 'poly', points });
const ellipse = (cx: number, cy: number, rx: number, ry: number): BodyShape => ({
  kind: 'ellipse',
  cx,
  cy,
  rx,
  ry,
});
const rect = (x: number, y: number, w: number, h: number, r = 4): BodyShape => ({
  kind: 'rect',
  x,
  y,
  w,
  h,
  r,
});

/** The left half's shapes are drawn again mirrored about x = 100. */
export interface BodyRegion {
  muscle: MuscleGroup;
  shapes: BodyShape[];
  /** Drawn once, on the center line. */
  center?: boolean;
}

const FRONT: BodyRegion[] = [
  { muscle: 'neck', shapes: [rect(92, 48, 16, 12, 3)], center: true },
  { muscle: 'traps', shapes: [poly([92, 58], [72, 68], [92, 66])] },
  { muscle: 'shoulders', shapes: [ellipse(64, 78, 12, 13)] },
  { muscle: 'chest', shapes: [poly([98, 68], [76, 70], [72, 96], [98, 102])] },
  { muscle: 'biceps', shapes: [ellipse(58, 112, 8, 19)] },
  { muscle: 'forearms', shapes: [poly([50, 134], [62, 134], [58, 180], [46, 178])] },
  { muscle: 'abdominals', shapes: [rect(85, 106, 30, 62, 6)], center: true },
  { muscle: 'abductors', shapes: [poly([74, 170], [84, 170], [78, 198], [70, 192])] },
  { muscle: 'quadriceps', shapes: [poly([86, 178], [74, 198], [76, 262], [90, 264], [94, 232])] },
  { muscle: 'adductors', shapes: [poly([99, 180], [90, 184], [95, 228], [99, 230])] },
  { muscle: 'calves', shapes: [poly([77, 278], [90, 278], [88, 348], [80, 348])] },
];

const BACK: BodyRegion[] = [
  { muscle: 'neck', shapes: [rect(92, 46, 16, 10, 3)], center: true },
  { muscle: 'traps', shapes: [poly([100, 54], [76, 70], [100, 94], [124, 70])], center: true },
  { muscle: 'shoulders', shapes: [ellipse(64, 78, 12, 13)] },
  { muscle: 'upper_back', shapes: [poly([98, 96], [80, 78], [76, 92], [96, 116])] },
  { muscle: 'lats', shapes: [poly([75, 96], [96, 120], [92, 152], [78, 142], [72, 112])] },
  { muscle: 'triceps', shapes: [ellipse(58, 112, 8, 19)] },
  { muscle: 'forearms', shapes: [poly([50, 134], [62, 134], [58, 180], [46, 178])] },
  { muscle: 'lower_back', shapes: [poly([92, 124], [108, 124], [114, 166], [86, 166])], center: true },
  { muscle: 'glutes', shapes: [ellipse(87, 186, 13, 16)] },
  { muscle: 'hamstrings', shapes: [poly([75, 206], [98, 208], [94, 262], [79, 262])] },
  { muscle: 'calves', shapes: [ellipse(85, 302, 9, 27)] },
];

/** The figure's outline parts (head, hands, feet, shins on the back), never shaded. */
export const BODY_OUTLINE: BodyShape[] = [
  ellipse(100, 26, 17, 20),
  ellipse(50, 190, 6, 9),
  ellipse(150, 190, 6, 9),
  ellipse(84, 360, 9, 6),
  ellipse(116, 360, 9, 6),
];

export const BODY_REGIONS: Record<BodySide, readonly BodyRegion[]> = { front: FRONT, back: BACK };

/** The muscles a side draws; the rest are listed beside the figure. */
export const DRAWN: Record<BodySide, ReadonlySet<MuscleGroup>> = {
  front: new Set(FRONT.map((r) => r.muscle)),
  back: new Set(BACK.map((r) => r.muscle)),
};

/** The same shape on the other half. */
export const mirrored = (s: BodyShape): BodyShape =>
  s.kind === 'poly'
    ? { kind: 'poly', points: s.points.map(([x, y]) => [200 - x, y]) }
    : s.kind === 'ellipse'
      ? { ...s, cx: 200 - s.cx }
      : { ...s, x: 200 - s.x - s.w };
