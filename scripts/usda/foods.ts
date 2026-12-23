// The rows of the bundled USDA foods file, from FoodData Central's SR Legacy JSON (public domain, CC0). A port of
// the Flutter app's tools/import_usda.dart. Diary entries and stars point at these ids, so ids, names, servings and
// macros must stay exactly as that tool made them (usda.test.ts checks every row); the rest of the label and the
// minerals and vitamins are new here.
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export interface SourceFood {
  fdcId: number;
  description: string;
  foodNutrients: { nutrient: { id: number; name: string; unitName: string }; amount?: number }[];
}

interface Source {
  id: number;
  name: string;
  unit: 'kcal' | 'g' | 'mg' | 'µg';
}

// USDA's nutrient ids. The name and unit are checked against the source on every food, so a wrong id or a changed
// unit stops the build instead of shipping numbers a thousand times off.
const MACROS = {
  kcal: { id: 1008, name: 'Energy', unit: 'kcal' }, // 1062 is the same in kJ
  protein: { id: 1003, name: 'Protein', unit: 'g' },
  carb: { id: 1005, name: 'Carbohydrate, by difference', unit: 'g' },
  fat: { id: 1004, name: 'Total lipid (fat)', unit: 'g' },
} as const satisfies Record<string, Source>;

const LABEL = {
  fiber: { id: 1079, name: 'Fiber, total dietary', unit: 'g' },
  saturatedFat: { id: 1258, name: 'Fatty acids, total saturated', unit: 'g' },
  transFat: { id: 1257, name: 'Fatty acids, total trans', unit: 'g' },
  cholesterol: { id: 1253, name: 'Cholesterol', unit: 'mg' },
  sodium: { id: 1093, name: 'Sodium, Na', unit: 'mg' },
  sugar: { id: 2000, name: 'Total Sugars', unit: 'g' },
} as const satisfies Record<string, Source>;

/** The `nutrients` column's keys, in the order they're written, each in the unit the app shows. */
export const NUTRIENT_SOURCES = [
  { key: 'calcium', id: 1087, name: 'Calcium, Ca', unit: 'mg' },
  { key: 'iron', id: 1089, name: 'Iron, Fe', unit: 'mg' },
  { key: 'magnesium', id: 1090, name: 'Magnesium, Mg', unit: 'mg' },
  { key: 'phosphorus', id: 1091, name: 'Phosphorus, P', unit: 'mg' },
  { key: 'potassium', id: 1092, name: 'Potassium, K', unit: 'mg' },
  { key: 'zinc', id: 1095, name: 'Zinc, Zn', unit: 'mg' },
  { key: 'copper', id: 1098, name: 'Copper, Cu', unit: 'mg' },
  { key: 'manganese', id: 1101, name: 'Manganese, Mn', unit: 'mg' },
  { key: 'selenium', id: 1103, name: 'Selenium, Se', unit: 'µg' },
  { key: 'vitamin_a', id: 1106, name: 'Vitamin A, RAE', unit: 'µg' }, // 1104 is IU
  { key: 'vitamin_c', id: 1162, name: 'Vitamin C, total ascorbic acid', unit: 'mg' },
  { key: 'vitamin_d', id: 1114, name: 'Vitamin D (D2 + D3)', unit: 'µg' }, // 1110 is IU
  { key: 'vitamin_e', id: 1109, name: 'Vitamin E (alpha-tocopherol)', unit: 'mg' },
  { key: 'vitamin_k', id: 1185, name: 'Vitamin K (phylloquinone)', unit: 'µg' },
  { key: 'thiamin', id: 1165, name: 'Thiamin', unit: 'mg' },
  { key: 'riboflavin', id: 1166, name: 'Riboflavin', unit: 'mg' },
  { key: 'niacin', id: 1167, name: 'Niacin', unit: 'mg' },
  { key: 'pantothenic_acid', id: 1170, name: 'Pantothenic acid', unit: 'mg' },
  { key: 'vitamin_b6', id: 1175, name: 'Vitamin B-6', unit: 'mg' },
  // Dietary folate equivalents, because the 400 µg daily value is in them. Where USDA gives only total folate
  // (1177) it's left out: that isn't the same measure, and is too low for fortified foods.
  { key: 'folate', id: 1190, name: 'Folate, DFE', unit: 'µg' },
  { key: 'vitamin_b12', id: 1178, name: 'Vitamin B-12', unit: 'µg' },
] as const satisfies readonly (Source & { key: string })[];

const SOURCES = new Map<number, Source>(
  [...Object.values(MACROS), ...Object.values(LABEL), ...NUTRIENT_SOURCES].map((s) => [s.id, s]),
);

export interface FoodRow {
  id: string;
  name: string;
  kcal_per_serving: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  saturated_fat_g: number | null;
  trans_fat_g: number | null;
  cholesterol_mg: number | null;
  sodium_mg: number | null;
  sugar_g: number | null;
  nutrients: string | null;
}

const URL_NAMESPACE = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');

/** UUID v5 of `usda:fdc:<id>`: the same food has the same id on every phone, in both apps. */
function foodId(fdcId: number): string {
  const b = createHash('sha1').update(URL_NAMESPACE).update(`usda:fdc:${fdcId}`).digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** A food per 100 g, or null when USDA lacks one of its core macros (as in the Flutter app's tool). */
export function toFoodRow(food: SourceFood): FoodRow | null {
  const amounts = new Map<number, number>();
  for (const { nutrient, amount } of food.foodNutrients) {
    const source = SOURCES.get(nutrient.id);
    if (!source) continue;
    if (nutrient.name !== source.name || nutrient.unitName !== source.unit) {
      throw new Error(
        `nutrient ${nutrient.id} is "${nutrient.name}" in ${nutrient.unitName}, expected "${source.name}" in ${source.unit}`,
      );
    }
    if (typeof amount === 'number') amounts.set(nutrient.id, amount);
  }
  const rounded = (source: Source) => {
    const amount = amounts.get(source.id);
    return amount === undefined ? null : round2(amount);
  };

  const kcal = rounded(MACROS.kcal);
  const protein = rounded(MACROS.protein);
  const carb = rounded(MACROS.carb);
  const fat = rounded(MACROS.fat);
  if (kcal === null || protein === null || carb === null || fat === null) return null;

  // Not rounded: two decimals would lose half of a value like 0.004 mg of manganese.
  const nutrients = NUTRIENT_SOURCES.flatMap(({ key, id }) => {
    const amount = amounts.get(id);
    return amount === undefined ? [] : [[key, amount] as const];
  });
  return {
    id: foodId(food.fdcId),
    name: food.description.trim(),
    kcal_per_serving: kcal,
    protein_g: protein,
    carb_g: carb,
    fat_g: fat,
    fiber_g: rounded(LABEL.fiber),
    saturated_fat_g: rounded(LABEL.saturatedFat),
    trans_fat_g: rounded(LABEL.transFat),
    cholesterol_mg: rounded(LABEL.cholesterol),
    sodium_mg: rounded(LABEL.sodium),
    sugar_g: rounded(LABEL.sugar),
    nutrients: nutrients.length ? JSON.stringify(Object.fromEntries(nutrients)) : null,
  };
}

/** Writes the file afresh. The columns are the app's `foods` columns, so rows copy across by name. */
export function writeFoods(path: string, rows: readonly FoodRow[]): void {
  rmSync(path, { force: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE foods (
      id TEXT NOT NULL PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT,
      barcode TEXT,
      serving_qty REAL NOT NULL,
      serving_unit TEXT NOT NULL,
      kcal_per_serving REAL NOT NULL,
      protein_g REAL NOT NULL,
      carb_g REAL NOT NULL,
      fat_g REAL NOT NULL,
      fiber_g REAL,
      saturated_fat_g REAL,
      trans_fat_g REAL,
      cholesterol_mg REAL,
      sodium_mg REAL,
      sugar_g REAL,
      source TEXT NOT NULL,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      nutrients TEXT
    )
  `);
  const insert = db.prepare(`
    INSERT INTO foods (id, name, serving_qty, serving_unit, kcal_per_serving, protein_g, carb_g, fat_g, fiber_g,
      saturated_fat_g, trans_fat_g, cholesterol_mg, sodium_mg, sugar_g, source, nutrients)
    VALUES (:id, :name, 100, 'g', :kcal_per_serving, :protein_g, :carb_g, :fat_g, :fiber_g,
      :saturated_fat_g, :trans_fat_g, :cholesterol_mg, :sodium_mg, :sugar_g, 'usda', :nutrients)
  `);
  db.exec('BEGIN');
  for (const row of rows) insert.run({ ...row });
  db.exec('COMMIT');
  db.exec('VACUUM');
  db.close();
}
