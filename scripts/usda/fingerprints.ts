// One short hash per row of a USDA foods file, over every column the Flutter app's file has. The Flutter app's
// hashes are fixtures/usda/flutter-foods.txt, so the test can prove this repo's file holds the same foods without
// keeping the old file here. Written once, from the Flutter app's assets/usda_foods.sqlite:
//   node scripts/usda/fingerprints.ts <usda_foods.sqlite> > fixtures/usda/flutter-foods.txt
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const FLUTTER_COLUMNS = [
  'id',
  'name',
  'brand',
  'barcode',
  'serving_qty',
  'serving_unit',
  'kcal_per_serving',
  'protein_g',
  'carb_g',
  'fat_g',
  'fiber_g',
  'source',
  'is_favorite',
];

/** Hash → the row it stands for, in id order. Numbers are hashed exactly, not rounded. */
export function fingerprints(db: DatabaseSync): Map<string, string> {
  const rows = db.prepare(`SELECT ${FLUTTER_COLUMNS.join(', ')} FROM foods ORDER BY id`).all();
  return new Map(
    rows.map((row) => {
      const text = JSON.stringify(FLUTTER_COLUMNS.map((column) => row[column]));
      return [createHash('sha256').update(text).digest('hex').slice(0, 16), text];
    }),
  );
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw new Error('usage: node scripts/usda/fingerprints.ts <usda_foods.sqlite>');
  const db = new DatabaseSync(path, { readOnly: true });
  console.log([...fingerprints(db).keys()].join('\n'));
  db.close();
}
