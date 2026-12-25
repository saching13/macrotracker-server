/* How something zoomed moves, for Android, whose scroll views can't zoom (zoom.tsx). */

export const MAX_ZOOM = 4;

export interface Point {
  x: number;
  y: number;
}
/** `x` and `y`: how far its middle is from the frame's. */
export interface Zoom extends Point {
  scale: number;
}
export const WHOLE: Zoom = { scale: 1, x: 0, y: 0 };

const clamp = (value: number, most: number) => Math.min(most, Math.max(-most, value));

/**
 * `z` at another scale, moved so that what was at `from` is at `to` (both
 * from the frame's middle), but never so far that the frame shows past its edge.
 */
export function zoomed(
  z: Zoom,
  scale: number,
  from: Point,
  to: Point,
  frame: { width: number; height: number },
): Zoom {
  const s = Math.min(MAX_ZOOM, Math.max(1, scale));
  const at = (axis: 'x' | 'y', side: number) =>
    clamp(to[axis] - ((from[axis] - z[axis]) * s) / z.scale, ((s - 1) * side) / 2);
  return { scale: s, x: at('x', frame.width), y: at('y', frame.height) };
}

/** The middle of the fingers, and how far apart the first two are (0 for one). */
export function fingers(touches: readonly { pageX: number; pageY: number }[]): Point & { apart: number } {
  const [a, b = a] = touches;
  if (!a || !b) return { x: 0, y: 0, apart: 0 };
  return {
    x: (a.pageX + b.pageX) / 2,
    y: (a.pageY + b.pageY) / 2,
    apart: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY),
  };
}
