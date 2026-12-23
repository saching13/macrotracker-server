import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';
import { fingerprints } from './fingerprints.ts';
import {
  NUTRIENT_SOURCES,
  SOURCE_ERRORS,
  type SourceFood,
  toFoodRow,
  toFoodRows,
  writeFoods,
} from './foods.ts';

const root = join(import.meta.dirname, '../..');
const assets = join(root, 'apps/mobile-macro/assets');

const amount = (id: number, number: string, name: string, unitName: string, value: number) => ({
  nutrient: { id, number, name, unitName },
  amount: value,
});
const core = [
  amount(1008, '208', 'Energy', 'kcal', 89),
  amount(1003, '203', 'Protein', 'g', 1.094),
  amount(1005, '205', 'Carbohydrate, by difference', 'g', 22.8),
  amount(1004, '204', 'Total lipid (fat)', 'g', 0.335),
];
const food = (...extra: SourceFood['foodNutrients']): SourceFood => ({
  fdcId: 173944,
  description: ' Bananas, raw ',
  foodNutrients: [...core, ...extra],
});

describe('a food from the source', () => {
  it('rounds macros to two decimals and leaves out what is not reported', () => {
    const row = toFoodRow(food());
    assert.equal(row?.name, 'Bananas, raw');
    assert.equal(row?.protein_g, 1.09);
    assert.equal(row?.fat_g, 0.34);
    assert.equal(row?.fiber_g, null);
    assert.equal(row?.sodium_mg, null);
    assert.equal(row?.nutrients, null);
  });

  it('keeps a reported 0, and nutrients as USDA gives them', () => {
    const row = toFoodRow(
      food(amount(1178, '418', 'Vitamin B-12', 'µg', 0), amount(1098, '312', 'Copper, Cu', 'mg', 0.078)),
    );
    assert.equal(row?.nutrients, '{"copper":0.078,"vitamin_b12":0}');
  });

  it('never takes IU or total folate for the unit the app shows', () => {
    const row = toFoodRow(
      food(
        amount(1110, '324', 'Vitamin D (D2 + D3), International Units', 'IU', 51),
        amount(1104, '318', 'Vitamin A, IU', 'IU', 162),
        amount(1177, '417', 'Folate, total', 'µg', 5),
      ),
    );
    assert.equal(row?.nutrients, null);
  });

  it('stops when the source changes a unit or an id', () => {
    assert.throws(() => toFoodRow(food(amount(1087, '301', 'Calcium, Ca', 'g', 5))), /1087/);
    assert.throws(() => toFoodRow(food(amount(1087, '301', 'Iron, Fe', 'mg', 5))), /1087/);
  });

  it('skips a food without its core macros', () => {
    assert.equal(toFoodRow({ ...food(), foodNutrients: core.slice(1) }), null);
  });

  describe('with a known source error', () => {
    const copper = (value: number) => amount(1098, '312', 'Copper, Cu', 'mg', value);
    const error = { fdcId: 173944, nutrientId: 1098, amount: 370 };

    it('leaves that value out as if it were not reported, and nothing else', () => {
      const [row] = toFoodRows([food(copper(370), amount(1087, '301', 'Calcium, Ca', 'mg', 5))], [error]);
      assert.equal(row?.nutrients, '{"calcium":5}');
    });

    it('stops when the source no longer has the value', () => {
      assert.throws(() => toFoodRows([food(copper(0.37))], [error]), /173944.*1098/);
      assert.throws(() => toFoodRows([food()], [error]), /173944.*1098/);
      assert.throws(() => toFoodRows([], [error]), /173944.*1098/);
    });
  });

  it('writes the same bytes for the same foods', () => {
    const dir = mkdtempSync(join(tmpdir(), 'usda-'));
    after(() => rmSync(dir, { recursive: true }));
    const row = toFoodRow(food())!;
    for (const name of ['a', 'b']) writeFoods(join(dir, name), [row]);
    assert.deepEqual(readFileSync(join(dir, 'a')), readFileSync(join(dir, 'b')));
  });
});

describe('the bundled file', () => {
  const path = join(assets, 'usda_foods.sqlite');
  const manifest = JSON.parse(readFileSync(join(assets, 'usda_foods.json'), 'utf8'));
  const db = new DatabaseSync(path, { readOnly: true });
  after(() => db.close());
  const all = db.prepare('SELECT * FROM foods').all();
  const named = (name: string) => {
    const row = all.find((r) => r.name === name);
    assert.ok(row, name);
    return { row, nutrients: JSON.parse(String(row.nutrients)) as Record<string, number> };
  };

  it("has the Flutter app's ids, names, servings and macros in every row, none missing or extra", () => {
    const flutter = readFileSync(join(root, 'fixtures/usda/flutter-foods.txt'), 'utf8').trim().split('\n');
    const ours = fingerprints(db);
    assert.equal(new Set(flutter).size, 7793);
    assert.equal(all.length, 7793);
    const expected = new Set(flutter);
    assert.deepEqual(
      [...ours].filter(([hash]) => !expected.has(hash)).map(([, row]) => row),
      [],
      "rows the Flutter app doesn't have",
    );
    assert.equal(flutter.filter((hash) => !ours.has(hash)).length, 0, 'Flutter rows missing here');
  });

  // The deliberate difference from the Flutter app's file: these columns, and nothing else.
  it('adds only the rest of the label, and nutrients', () => {
    const columns = db
      .prepare('PRAGMA table_info(foods)')
      .all()
      .map((c) => c.name);
    assert.deepEqual(columns, [
      ...['id', 'name', 'brand', 'barcode', 'serving_qty', 'serving_unit', 'kcal_per_serving'],
      ...['protein_g', 'carb_g', 'fat_g', 'fiber_g'],
      ...['saturated_fat_g', 'trans_fat_g', 'cholesterol_mg', 'sodium_mg', 'sugar_g'],
      ...['source', 'is_favorite', 'nutrients'],
    ]);
    const { n } = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get()!;
    assert.equal(n, 1);
    assert.ok(all.every((row) => row.source === 'usda'));
  });

  it('holds only known nutrients, as numbers from 0 up, in 4,000 characters', () => {
    const keys = new Set<string>(NUTRIENT_SOURCES.map((n) => n.key));
    assert.equal(keys.size, 21);
    const seen = new Set<string>();
    for (const row of all) {
      if (row.nutrients === null) continue;
      assert.ok(String(row.nutrients).length <= 4000);
      const entries = Object.entries(JSON.parse(String(row.nutrients)));
      assert.ok(entries.length > 0, String(row.name));
      for (const [key, value] of entries) {
        assert.ok(keys.has(key), key);
        assert.ok(typeof value === 'number' && value >= 0, `${row.name}: ${key}`);
        seen.add(key);
      }
    }
    assert.deepEqual(seen, keys);
  });

  it('agrees with USDA on foods anyone can look up', () => {
    const banana = named('Bananas, raw');
    assert.equal(banana.nutrients.potassium, 358);
    assert.equal(banana.nutrients.vitamin_b6, 0.367);
    assert.equal(banana.row.sugar_g, 12.2);
    const milk = named('Milk, whole, 3.25% milkfat, with added vitamin D');
    assert.equal(milk.nutrients.calcium, 113);
    assert.equal(milk.nutrients.vitamin_d, 1.3); // µg; USDA also lists 51 IU
    assert.equal(milk.row.saturated_fat_g, 1.86);
    assert.equal(milk.row.cholesterol_mg, 10);
    assert.equal(milk.row.sodium_mg, 43);
    assert.equal(named('Carrots, raw').nutrients.vitamin_a, 835); // µg RAE; USDA also lists 16,700 IU
    // Enriched flour's DFE counts its folic acid 1.7 times: more than its total folate, 183 µg.
    assert.equal(named('Wheat flour, white, all-purpose, enriched, bleached').nutrients.folate, 291);
  });

  it("leaves out the source's impossible values, and keeps high ones that are real", () => {
    assert.equal(SOURCE_ERRORS.length, 10);
    const toddler = named(
      'Toddler drink, MEAD JOHNSON, PurAmino Toddler Powder, with ARA and DHA, not reconstituted',
    );
    assert.ok(!('copper' in toddler.nutrients) && !('manganese' in toddler.nutrients));
    assert.equal(toddler.nutrients.zinc, 5);
    const baby = named('Babyfood, GERBER, 2nd Foods, apple, carrot and squash, organic');
    assert.ok(!('vitamin_c' in baby.nutrients));
    assert.equal(named('Beverages, tea, instant, unsweetened, powder').nutrients.manganese, 133);
    const manganese = all.map(
      (r) => (JSON.parse(String(r.nutrients)) as Record<string, number> | null)?.manganese ?? 0,
    );
    assert.equal(Math.max(...manganese), 133);
  });

  it('matches its manifest', () => {
    const bytes = readFileSync(path);
    assert.equal(manifest.rows, all.length);
    assert.equal(manifest.bytes, bytes.length);
    assert.equal(manifest.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.match(manifest.source.url, /^https:\/\/fdc\.nal\.usda\.gov\//);
    assert.match(manifest.source.sha256, /^[0-9a-f]{64}$/);
  });
});
