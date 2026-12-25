import { describe, expect, it } from 'vitest';
import { body } from '../src/index.js';

const row = (id: string, value: number, more: Partial<body.BodyMetricRow> = {}): body.BodyMetricRow => ({
  id,
  local_date: '2026-03-01',
  metric: 'waist',
  value,
  source: 'manual',
  health_uuid: null,
  created_at: '2026-03-01T08:00:00.000Z',
  ...more,
});

describe('metrics', () => {
  it('labels are in title case', () => {
    expect(body.metricByKey('bicep_left')?.label).toBe('Left Biceps');
    expect(body.metricByKey('waist_to_height')?.label).toBe('Waist-to-Height');
    expect(body.GROUPS.map((g) => g.label)).toEqual([
      'Upper Body',
      'Arms',
      'Legs',
      'Body Composition',
      'Ratios',
    ]);
  });

  it.each(['wrist', '', 'toString'])('%j is no metric', (key) => {
    expect(body.metricByKey(key)).toBeNull();
  });
});

describe('two values of a metric on a day', () => {
  const later = { created_at: '2026-03-01T09:00:00.000Z' };

  it('the newest counts, in any order', () => {
    const rows = [row('z', 90), row('a', 91, later), row('y', 92)];
    for (const order of [rows, [...rows].reverse()]) {
      expect(body.allSeries(order, null).waist).toEqual([{ date: '2026-03-01', value: 91, id: 'a' }]);
    }
  });

  it('written at the same time, the larger id counts', () => {
    const rows = [row('a', 90), row('b', 91)];
    for (const order of [rows, [...rows].reverse()]) {
      expect(body.allSeries(order, null).waist!.map((p) => p.id)).toEqual(['b']);
    }
  });

  it('the rows given are left as they were', () => {
    const rows = [row('b', 91, later), row('a', 90)];
    const before = structuredClone(rows);
    body.allSeries(rows, null);
    expect(rows).toEqual(before);
  });

  it('ratios use the ones that count', () => {
    const rows = [
      row('w1', 90),
      row('w2', 80, later),
      row('h1', 100, { metric: 'hips' }),
      row('h2', 160, { metric: 'hips', ...later }),
    ];
    const series = body.allSeries(rows, 160);
    expect(series.waist_to_hip).toEqual([{ date: '2026-03-01', value: 0.5, id: null }]);
    expect(series.waist_to_height).toEqual([{ date: '2026-03-01', value: 0.5, id: null }]);
  });
});

it('a metric this version doesn’t know is skipped', () => {
  const series = body.allSeries(
    [row('a', 17, { metric: 'wrist' }), row('b', 1, { metric: '__proto__' })],
    180,
  );
  expect(Object.keys(series)).toEqual(body.METRICS.map((m) => m.key));
  expect(Object.values(series).flat()).toEqual([]);
});

describe('settings', () => {
  it.each([null, '', 'waist', '{"waist":true}', '"waist"', 'null', '3'])('%j is the default', (raw) => {
    expect(body.readVisible(raw)).toEqual(['waist', 'body_fat']);
    expect(body.readPinned(raw, ['waist', 'body_fat'])).toEqual(['body_fat', 'waist']);
  });

  it('entries that aren’t known metrics are ignored', () => {
    const raw = '["wrist", 3, null, "hips", ["neck"], "hips"]';
    expect(body.readVisible(raw)).toEqual(['hips']);
    expect(body.readPinned(raw, ['neck', 'hips'])).toEqual(['hips']);
  });

  it('only visible metrics are pinned, three at most', () => {
    expect(body.readPinned(null, ['waist'])).toEqual(['waist']);
    expect(body.readPinned('["neck","hips","chest","waist"]', ['waist', 'neck'])).toEqual(['neck', 'waist']);
    const four = ['neck', 'chest', 'waist', 'hips'];
    expect(body.readPinned('["neck","hips","chest","waist"]', four)).toEqual(['neck', 'hips', 'chest']);
  });

  it('showing and hiding keeps what this version doesn’t know', () => {
    expect(JSON.parse(body.withVisible('["wrist","waist"]', 'hips', true))).toEqual([
      'wrist',
      'waist',
      'hips',
    ]);
    expect(JSON.parse(body.withVisible('["wrist","waist"]', 'waist', false))).toEqual(['wrist']);
    expect(JSON.parse(body.withVisible('["waist"]', 'waist', true))).toEqual(['waist']);
    expect(JSON.parse(body.withVisible('oops', 'neck', true))).toEqual(['waist', 'body_fat', 'neck']);
  });

  it('pinning keeps what this version doesn’t know', () => {
    const visible = ['neck', 'chest', 'waist', 'hips'];
    const pin = (raw: string | null, key: string, on: boolean): unknown => {
      const text = body.withPinned(raw, visible, key, on);
      return text === null ? null : JSON.parse(text);
    };
    expect(pin('["wrist","waist"]', 'hips', true)).toEqual(['wrist', 'waist', 'hips']);
    expect(pin('["wrist","waist"]', 'waist', false)).toEqual(['wrist']);
    expect(pin('["waist"]', 'waist', true)).toEqual(['waist']);
  });

  it('a fourth can’t be pinned; a hidden one takes no place', () => {
    const visible = ['neck', 'chest', 'waist', 'hips'];
    expect(body.withPinned('["neck","chest","waist"]', visible, 'hips', true)).toBeNull();
    expect(body.withPinned('["neck","chest","waist"]', visible, 'neck', true)).not.toBeNull();
    const text = body.withPinned('["body_fat","chest","waist"]', visible, 'hips', true);
    expect(body.readPinned(text, visible)).toEqual(['chest', 'waist', 'hips']);
    // Shown again, the hidden one doesn't push out the one just pinned.
    expect(body.readPinned(text, [...visible, 'body_fat'])).toEqual(['chest', 'waist', 'hips']);
  });
});
