import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { history, units } from '../src/index.js';

/**
 * What the Flutter app reads in made-up exports, and what it would add
 * (scripts/gen-switch-fixtures.sh; its revision is `source`). Numbers match bit for bit.
 */
interface Vectors {
  reads: {
    name: string;
    files: Record<string, string>;
    result: {
      source: history.History['source'];
      unitKnown: boolean;
      days: history.HistoryDay[];
      weights: (history.HistoryWeight & { kg: number })[];
    } | null;
    error: string | null;
  }[];
  plans: {
    seed: number;
    unit: units.UnitMass;
    today: string;
    history: history.History;
    have: { intakes: Record<string, number>; weights: Record<string, number> };
    plan: history.HistoryPlan;
  }[];
}
const file = new URL('../../../fixtures/switch/history.json', import.meta.url);
const vectors = JSON.parse(readFileSync(file, 'utf8')) as Vectors;

describe('history, as the Flutter app reads it', () => {
  it.each(vectors.reads.map((r) => [r.name, r] as const))('%s', (name, { files, result, error }) => {
    const parts = new Map(Object.entries(files));
    const read = () => (name.endsWith('.xlsx') ? history.readSpreadsheet(parts) : history.readCsvs(parts));
    if (result === null) {
      expect(read).toThrow(history.HistoryError);
      expect(read).toThrow(error!);
      return;
    }
    const got = read();
    expect(got.source).toBe(result.source);
    expect(got.unit !== null).toBe(result.unitKnown);
    expect(got.days).toEqual(result.days);
    expect(got.weights).toEqual(result.weights.map(({ date, value }) => ({ date, value })));
    expect(got.weights.map((w) => units.displayToKg(w.value, got.unit ?? 'kg'))).toEqual(
      result.weights.map((w) => w.kg),
    );
  });
});

describe('what an import adds, as the Flutter app plans it', () => {
  it.each(vectors.plans.map((p) => [p.seed, p] as const))('seed %i', (_, p) => {
    expect(history.planHistory(p.history, p.unit, p.have, p.today)).toEqual(p.plan);
  });
});
