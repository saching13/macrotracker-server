import type { LocalWrite } from '@macrotracker/mobile-core/sync';
import { body, engine, type insights, type SYNCED_META_KEYS, type SyncTable } from '@macrotracker/shared';
import { and, eq } from 'drizzle-orm';
import { app_meta, body_metric_entries, user_profile } from '../db/schema';
import { localDate } from '../time';
import type { LocalTable, MacroData } from './macro-data';
import { checkSynced } from './plan-actions';

/*
 * Body measurements: reading them, and every change to them. As in
 * actions.ts, a change reads and writes without waiting in between, and is
 * one transaction. Values are in cm, % and kg.
 */

type Write = LocalWrite<SyncTable>;

/** An account setting's saved text; null when it isn't set. */
export const metaText = (data: MacroData, key: (typeof SYNCED_META_KEYS)[number]): string | null =>
  data.db.select().from(app_meta).where(eq(app_meta.key, key)).get()?.value ?? null;

// ── reading ──

export const METRIC_TABLES = [
  'body_metric_entries',
  'app_meta',
  'user_profile',
] as const satisfies readonly LocalTable[];

export interface MetricsView {
  /** The metrics shown, by key, in the order of `body.METRICS`. */
  visible: string[];
  /** Those of them pinned, in the order they were. */
  pinned: string[];
  /** Every metric's values by key, hidden ones too: oldest first, one a day. */
  series: Record<string, body.MetricPoint[]>;
}

export const metricsView = (data: MacroData): MetricsView =>
  data.cached('metrics', METRIC_TABLES, () => {
    const visible = body.readVisible(metaText(data, 'body_metrics_visible'));
    const height = data.db.select({ cm: user_profile.height_cm }).from(user_profile).get()?.cm ?? null;
    return {
      visible,
      pinned: body.readPinned(metaText(data, 'body_metrics_pinned'), visible),
      series: data.cached(`metric-series:${height}`, ['body_metric_entries'], () =>
        body.allSeries(data.db.select().from(body_metric_entries).all(), height),
      ),
    };
  });

// ── measurements ──

const UNIT: Record<body.MetricKind, string> = { circumference: 'cm', percent: '%', mass: 'kg', ratio: '' };

const remove = (id: string): Write => ({ table: 'body_metric_entries', op: 'delete', id });

/** Every row of a metric on a day: only one, unless two apps wrote. */
const dayRows = (data: MacroData, date: string, key: string): body.BodyMetricRow[] =>
  data.db
    .select()
    .from(body_metric_entries)
    .where(and(eq(body_metric_entries.local_date, date), eq(body_metric_entries.metric, key)))
    .all();

/** What saving one metric's value for a day takes; nothing when it's what is stored. */
function measurementWrites(data: MacroData, date: string, key: string, value: number | null): Write[] {
  const metric = body.metricByKey(key);
  if (metric === null || metric.kind === 'ratio') throw new Error(`This can’t be measured: ${key}`);
  const stored = dayRows(data, date, key);
  if (value === null) return stored.map((r) => remove(r.id));
  const counted = body.allSeries(stored, null)[key]![0];
  // Not even checked: another app may have saved it.
  if (counted?.value === value) return [];
  const { min, max } = body.METRIC_RANGE[metric.kind];
  if (!(value >= min && value <= max)) {
    throw new Error(`${metric.label} must be between ${min} and ${max} ${UNIT[metric.kind]}.`);
  }
  const before = stored.find((r) => r.id === counted?.id);
  const row: body.BodyMetricRow = {
    ...(before ?? { id: data.uuid(), local_date: date, metric: key, created_at: data.now().toISOString() }),
    value,
    source: 'manual',
    health_uuid: null,
  };
  return [
    { table: 'body_metric_entries', op: 'upsert', row },
    ...stored.filter((r) => r.id !== row.id).map((r) => remove(r.id)),
  ];
}

/**
 * Saves a day's values, by metric; null removes the day's. One that's given
 * but hasn't changed keeps its row as it is. Allowed while syncing, as a
 * weigh-in is.
 */
export async function saveMeasurements(
  data: MacroData,
  date: string,
  values: Readonly<Record<string, number | null>>,
): Promise<void> {
  if (engine.fromDay(engine.toDay(date)) !== date) throw new Error(`Not a date: ${date}`);
  if (date > localDate(data.now())) throw new Error('A measurement can’t be after today.');
  const writes = Object.entries(values).flatMap(([key, v]) => measurementWrites(data, date, key, v));
  if (writes.length > 0) await data.write(writes);
}

/**
 * Deletes a day's value of a metric, by its row: any older duplicates of that
 * day go too, or one of them would show in its place. Returns all of them for
 * `restoreMeasurement`; none when it was already gone.
 */
export async function deleteMeasurement(data: MacroData, id: string): Promise<body.BodyMetricRow[]> {
  const row = data.db.select().from(body_metric_entries).where(eq(body_metric_entries.id, id)).get();
  if (!row) return [];
  const rows = dayRows(data, row.local_date, row.metric);
  await data.write(rows.map((r) => remove(r.id)));
  return rows;
}

/** Undo: exactly the rows `deleteMeasurement` returned. */
export async function restoreMeasurement(
  data: MacroData,
  rows: readonly body.BodyMetricRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await data.write(rows.map((row): Write => ({ table: 'body_metric_entries', op: 'upsert', row })));
}

// ── settings ──

const setting = (key: (typeof SYNCED_META_KEYS)[number], value: string): Write => ({
  table: 'app_meta',
  op: 'upsert',
  row: { key, value },
});

function checkMetric(key: string): void {
  if (body.metricByKey(key) === null) throw new Error(`Not a measurement: ${key}`);
}

/** Shows a metric or hides it, which also unpins it. */
export async function setMetricVisible(data: MacroData, key: string, on: boolean): Promise<void> {
  checkSynced(data);
  checkMetric(key);
  if (metricsView(data).visible.includes(key) === on) return;
  const visible = body.withVisible(metaText(data, 'body_metrics_visible'), key, on);
  const writes = [setting('body_metrics_visible', visible)];
  if (!on) {
    const pinned = body.withPinned(
      metaText(data, 'body_metrics_pinned'),
      body.readVisible(visible),
      key,
      false,
    );
    writes.push(setting('body_metrics_pinned', pinned!));
  }
  await data.write(writes);
}

/** Pins a metric that's shown, or unpins one. False: three others are pinned already. */
export async function setMetricPinned(data: MacroData, key: string, on: boolean): Promise<boolean> {
  checkSynced(data);
  checkMetric(key);
  const { visible, pinned } = metricsView(data);
  if (pinned.includes(key) === on) return true;
  if (on && !visible.includes(key)) throw new Error('This measurement isn’t shown.');
  const next = body.withPinned(metaText(data, 'body_metrics_pinned'), visible, key, on);
  if (next === null) return false;
  await data.write([setting('body_metrics_pinned', next)]);
  return true;
}

/** What Insights covers, for the account. */
export async function setInsightsRange(data: MacroData, range: insights.Range): Promise<void> {
  if (metaText(data, 'insights_range') === range) return;
  await data.write([setting('insights_range', range)]);
}
