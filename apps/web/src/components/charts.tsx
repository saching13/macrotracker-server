import { addDays, daysBetween, weekStartOf, type WeekStart } from '@macrotracker/shared/fitness';

/*
 * Small charts for the fitness pages: bars and a heat map are plain HTML
 * (crisp text at any width), the line is SVG. Each one reads as a sentence
 * to assistive technology instead of its marks.
 */

export interface BarPoint {
  key: string;
  /** Under the bar (shown for some bars when there are many). */
  label: string;
  value: number;
}

export function BarChart({
  points,
  format,
  summary,
  color = 'var(--kcal)',
}: {
  points: BarPoint[];
  format: (v: number) => string;
  summary: string;
  color?: string;
}) {
  if (points.length === 0) return <div className="row secondary">No data in this range.</div>;
  const max = Math.max(...points.map((p) => p.value), 0);
  const every = Math.ceil(points.length / 8);
  return (
    <div className="bar-chart" role="img" aria-label={summary}>
      <div className="bars">
        {points.map((p) => (
          <div key={p.key} className="bar" title={`${p.label}: ${format(p.value)}`}>
            <div style={{ height: `${max > 0 ? (p.value / max) * 100 : 0}%`, background: color }} />
          </div>
        ))}
      </div>
      <div className="bar-labels secondary small" aria-hidden="true">
        {points.map((p, i) => (
          <span key={p.key}>{i % every === 0 ? p.label : ''}</span>
        ))}
      </div>
      <div className="bar-max secondary small" aria-hidden="true">
        {format(max)}
      </div>
    </div>
  );
}

export interface LinePoint {
  key: string;
  label: string;
  value: number;
}

/** One series, oldest first, with the first, best and latest values spelled out. */
export function LineChart({
  points,
  format,
  name,
  color = 'var(--weight)',
}: {
  points: LinePoint[];
  format: (v: number) => string;
  name: string;
  color?: string;
}) {
  if (points.length === 0) return <div className="row secondary">No data in this range.</div>;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || Math.max(Math.abs(hi) * 0.1, 1);
  const w = 600;
  const h = 160;
  const pad = 10;
  const x = (i: number) => (points.length === 1 ? w / 2 : pad + (i / (points.length - 1)) * (w - pad * 2));
  const y = (v: number) => h - pad - ((v - (hi === lo ? lo - span / 2 : lo)) / span) * (h - pad * 2);
  const first = points[0]!;
  const last = points.at(-1)!;
  const summary = `${name}: ${points.length} points from ${first.label} (${format(first.value)}) to ${last.label} (${format(last.value)}); highest ${format(hi)}.`;
  return (
    <figure className="line-chart">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={summary}>
        <polyline
          points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}
          style={{ stroke: color }}
          vectorEffect="non-scaling-stroke"
        />
        {points.length <= 40 &&
          points.map((p, i) => (
            <line
              key={p.key}
              x1={x(i)}
              x2={x(i)}
              y1={y(p.value)}
              y2={y(p.value)}
              style={{ stroke: color }}
              className="dot"
              vectorEffect="non-scaling-stroke"
            />
          ))}
      </svg>
      <figcaption className="chart-legend secondary small">
        <span>{first.label}</span>
        <span>
          Latest <strong className="numeric">{format(last.value)}</strong> · best{' '}
          <strong className="numeric">{format(hi)}</strong>
        </span>
        <span>{last.label}</span>
      </figcaption>
    </figure>
  );
}

/** Training days as a calendar heat map: one column per week, darker for more. */
export function HeatMap({
  from,
  to,
  weekStart,
  values,
  summary,
}: {
  from: string;
  to: string;
  weekStart: WeekStart;
  /** Date → how much (0 or missing: nothing). */
  values: Map<string, number>;
  summary: string;
}) {
  const start = weekStartOf(from, weekStart);
  const weeks = Math.floor(daysBetween(start, to) / 7) + 1;
  const max = Math.max(1, ...values.values());
  const cells: { date: string; level: number; out: boolean }[] = [];
  for (let wk = 0; wk < weeks; wk++) {
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, wk * 7 + d);
      const v = values.get(date) ?? 0;
      cells.push({
        date,
        level: v === 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)),
        out: date < from || date > to,
      });
    }
  }
  return (
    <div className="heatmap-wrap">
      <div
        className="heatmap"
        role="img"
        aria-label={summary}
        style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }}
      >
        {cells.map((c) => (
          <span
            key={c.date}
            className={`cell l${c.level}${c.out ? ' out' : ''}`}
            title={c.out ? undefined : `${c.date}${c.level ? '' : ': rest'}`}
            data-date={c.date}
          />
        ))}
      </div>
    </div>
  );
}

/** A horizontal share bar with an optional mark for the previous period. */
export function ShareBar({
  value,
  previous,
  color,
}: {
  value: number;
  previous?: number | null;
  color?: string;
}) {
  return (
    <div className="meter share" aria-hidden="true">
      <div style={{ width: `${Math.min(100, value * 100)}%`, background: color ?? 'var(--kcal)' }} />
      {previous != null && (
        <span className="previous" style={{ left: `${Math.min(100, previous * 100)}%` }} />
      )}
    </div>
  );
}
