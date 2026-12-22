import { ManualClock } from '../../test/timers';
import { workoutPhone } from '../../test/workout';
import {
  MEASURES,
  chartView,
  deleteDateWrites,
  formatValue,
  latestValues,
  measurementWrites,
  measurementsByDate,
  parseValues,
  summaryLine,
  valueText,
} from '../../src/measures/measures';
import type { BodyMeasurementRow } from '../../src/workout/types';

const empty = Object.fromEntries(MEASURES.map((m) => [m.key, null])) as Omit<
  BodyMeasurementRow,
  'id' | 'date'
>;
const m = (id: string, date: string, over: Partial<BodyMeasurementRow> = {}): BodyMeasurementRow => ({
  ...empty,
  id,
  date,
  ...over,
});
const cm = { unit: 'kg' as const, length: 'cm' as const };
const inch = { unit: 'lb' as const, length: 'in' as const };

it('measures bf%, lean mass and 14 circumferences', () => {
  expect(MEASURES).toHaveLength(16);
  expect(MEASURES.filter((x) => x.kind === 'length')).toHaveLength(14);
});

describe('one per date', () => {
  it('a date’s measurement is its most recently changed row, then the last by id; newest date first', () => {
    const rows = [
      m('a', '2026-11-01', { waist_cm: 80 }),
      m('b', '2026-11-01', { waist_cm: 82 }),
      m('c', '2026-11-08'),
    ];
    expect(measurementsByDate(rows).map((r) => r.id)).toEqual(['c', 'b']);
    const stamps = new Map([
      ['a', '2026-11-02T10:00:00.000Z'],
      ['b', '2026-11-01T10:00:00.000Z'],
    ]);
    expect(measurementsByDate(rows, stamps).map((r) => r.id)).toEqual(['c', 'a']);
  });

  it('saving a date writes into the row that counts and removes the date’s others', () => {
    const rows = [m('a', '2026-11-01', { waist_cm: 80 }), m('b', '2026-11-01', { waist_cm: 82 })];
    const stamps = new Map([['a', '2026-11-02T10:00:00.000Z']]);
    const w = measurementWrites({
      date: '2026-11-01',
      values: { waist_cm: 81, bf_percent: 18 },
      rows,
      changedAt: stamps,
      newId: () => 'new',
    });
    expect(w).toEqual([
      {
        table: 'fit_body_measurements',
        op: 'upsert',
        row: { ...m('a', '2026-11-01'), waist_cm: 81, bf_percent: 18 },
      },
      { table: 'fit_body_measurements', op: 'delete', id: 'b' },
    ]);
  });

  it('a new date gets a new row; moving one to another date removes the old date', () => {
    const rows = [m('a', '2026-11-01', { waist_cm: 80 })];
    expect(
      measurementWrites({ date: '2026-11-03', values: { neck_cm: 40 }, rows, newId: () => 'new' }),
    ).toEqual([
      { table: 'fit_body_measurements', op: 'upsert', row: { ...m('new', '2026-11-03'), neck_cm: 40 } },
    ]);
    const moved = measurementWrites({
      date: '2026-11-03',
      values: { waist_cm: 80 },
      rows,
      newId: () => 'new',
      from: '2026-11-01',
    });
    expect(moved.map((x) => (x.op === 'delete' ? `delete ${x.id}` : `upsert ${String(x.row.id)}`))).toEqual([
      'upsert new',
      'delete a',
    ]);
  });

  it('refuses nothing to save, a bad date and values out of range', () => {
    const base = { rows: [], newId: () => 'x' };
    expect(() => measurementWrites({ ...base, date: '2026-11-01', values: {} })).toThrow(
      'at least one value',
    );
    expect(() => measurementWrites({ ...base, date: '11/01/2026', values: { neck_cm: 40 } })).toThrow(
      'YYYY-MM-DD',
    );
    expect(() => measurementWrites({ ...base, date: '2026-11-01', values: { bf_percent: 140 } })).toThrow(
      'Body Fat: out of range',
    );
    expect(() => measurementWrites({ ...base, date: '2026-02-30', values: { neck_cm: 40 } })).toThrow(
      'That date doesn’t exist',
    );
  });

  it('deleting a date removes every row on it', () => {
    const rows = [m('a', '2026-11-01'), m('b', '2026-11-01'), m('c', '2026-11-02')];
    expect(deleteDateWrites('2026-11-01', rows).map((w) => (w.op === 'delete' ? w.id : ''))).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('units', () => {
  it('lengths are typed and shown in inches for an inch user, stored in cm', () => {
    const v = parseValues({ waist_cm: '32', bf_percent: '18.5', lean_mass_kg: '150' }, inch);
    expect(v.waist_cm).toBeCloseTo(81.28, 4);
    expect(v.bf_percent).toBe(18.5);
    expect(v.lean_mass_kg).toBeCloseTo(68.0389, 3);
    expect(v.neck_cm).toBeNull();
    expect(valueText('length', v.waist_cm!, inch)).toBe('32');
    expect(formatValue('length', 81.28, inch)).toBe('32 in');
    expect(formatValue('mass', 78.1, inch)).toBe('172.18 lb');
    expect(formatValue('percent', 18.5, cm)).toBe('18.5%');
    expect(() => parseValues({ neck_cm: 'thick' }, cm)).toThrow('Neck: enter a number');
    expect(summaryLine(m('a', '2026-11-01', { bf_percent: 18, waist_cm: 81.28 }), inch)).toBe(
      'Body Fat 18% · Waist 32 in',
    );
  });
});

describe('the chart', () => {
  const rows = [
    m('a', '2026-06-01', { waist_cm: 84 }),
    m('b', '2026-10-15', { waist_cm: 82 }),
    m('c', '2026-11-20', { waist_cm: 81, bf_percent: 17 }),
  ];
  const base = { today: '2026-12-01', measurements: rows, weight: null, units: cm };

  it('the latest value, the points in range oldest first', () => {
    const c = chartView({ ...base, metric: 'waist_cm', range: '3m' });
    expect(c.latest).toEqual({ date: '2026-11-20', text: '81 cm' });
    expect(c.points).toEqual([
      { date: '2026-10-15', value: 82 },
      { date: '2026-11-20', value: 81 },
    ]);
    expect(c.goal).toBeNull();
    expect(c.domain!.min).toBeLessThan(81);
    expect(c.domain!.max).toBeGreaterThan(82);
    expect(chartView({ ...base, metric: 'waist_cm', range: 'all' }).points).toHaveLength(3);
    expect(chartView({ ...base, metric: 'waist_cm', range: '1m' }).points).toEqual([
      { date: '2026-11-20', value: 81 },
    ]);
  });

  it('in the user’s length unit', () => {
    const c = chartView({ ...base, units: inch, metric: 'waist_cm', range: '1m' });
    expect(c.points[0]!.value).toBeCloseTo(31.89, 2);
    expect(c.latest?.text).toBe('31.89 in');
  });

  it('a metric with no values, and weight with no source yet', () => {
    expect(chartView({ ...base, metric: 'neck_cm', range: 'all' }).empty).toBe('no_values');
    expect(chartView({ ...base, metric: 'weight', range: 'all' })).toMatchObject({
      empty: 'no_source',
      points: [],
    });
  });

  it('body weight from a source, with the goal range as a band in the user’s unit', () => {
    const c = chartView({
      ...base,
      units: inch,
      metric: 'weight',
      range: '1m',
      weight: {
        entries: [
          { date: '2026-11-25', kg: 80 },
          { date: '2026-11-28', kg: 79 },
        ],
      },
      goalWeightKg: { min: 75, max: null },
    });
    expect(c.empty).toBeNull();
    expect(c.latest?.text).toBe('174.16 lb');
    expect(c.goal!.min).toBeCloseTo(165.35, 2);
    expect(c.goal!.max).toBeNull();
    // The axis covers the band too.
    expect(c.domain!.min).toBeLessThan(165.35);
  });
});

describe('latest values', () => {
  const rows = [
    m('a', '2026-06-01', { waist_cm: 84, neck_cm: 40 }),
    m('b', '2026-11-20', { waist_cm: 81.28 }),
    m('ahead', '2027-01-01', { waist_cm: 70 }),
  ];
  const at = (weight: Parameters<typeof latestValues>[0]['weight']) =>
    latestValues({ today: '2026-12-01', measurements: rows, weight, units: inch });

  it('every measurement, weight first, with its newest value up to today', () => {
    const all = at(null);
    expect(all).toHaveLength(17);
    expect(all[0]).toEqual({ key: 'weight', label: 'Weight', text: null });
    expect(all.find((v) => v.key === 'waist_cm')!.text).toBe('32 in');
    expect(all.find((v) => v.key === 'neck_cm')!.text).toBe('15.75 in');
    expect(all.find((v) => v.key === 'left_bicep_cm')).toEqual({
      key: 'left_bicep_cm',
      label: 'Left Bicep',
      text: null,
    });
  });

  it('body weight from its source', () => {
    expect(at({ entries: [{ date: '2026-11-28', kg: 79 }] })[0]!.text).toBe('174.16 lb');
  });
});

describe('on the phone', () => {
  it('two rows for one date (two offline phones): the later edit counts, and saving folds them into one', async () => {
    const p = await workoutPhone(new ManualClock());
    const snap = () => p.live.getSnapshot();
    await p.seed([
      { table: 'fit_body_measurements', op: 'upsert', row: m('first', '2026-11-01', { waist_cm: 80 }) },
    ]);
    await p.seed([
      { table: 'fit_body_measurements', op: 'upsert', row: m('a-second', '2026-11-01', { waist_cm: 82 }) },
    ]);
    await p.live.load();
    expect(snap().measurements).toHaveLength(2);
    const counts = () => measurementsByDate(snap().measurements, snap().stamps.fit_body_measurements);
    // "first" sorts last by id, but "a-second" was written later.
    expect(counts().map((r) => [r.id, r.waist_cm])).toEqual([['a-second', 82]]);
    await p.live.save(
      measurementWrites({
        date: '2026-11-01',
        values: { waist_cm: 81 },
        rows: snap().measurements,
        changedAt: snap().stamps.fit_body_measurements,
        newId: () => 'unused',
      }),
    );
    expect(snap().measurements.map((r) => [r.id, r.waist_cm])).toEqual([['a-second', 81]]);
    await p.live.save(deleteDateWrites('2026-11-01', snap().measurements));
    expect(await p.rows('fit_body_measurements')).toEqual([]);
  });
});
