// Builds apps/mobile-macro/assets/usda_foods.sqlite and its manifest from USDA's "SR Legacy" JSON download
// (`make usda-foods` downloads it and runs this). The download isn't committed; the output is.
//   node scripts/usda/build.ts <download.zip> <out.sqlite>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { type SourceFood, toFoodRow, writeFoods } from './foods.ts';

// https://fdc.nal.usda.gov/download-datasets, "SR Legacy", 04/2018 (USDA's last release of it).
const SOURCE = {
  url: 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2018-04.zip',
  sha256: '0fe8ae486a2c8eb42cb96413f058deb51863a46c8fb8eeb4b1fb45006dd338ef',
};

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

const [zip, output] = process.argv.slice(2);
if (!zip || !output?.endsWith('.sqlite')) {
  console.error('usage: node scripts/usda/build.ts <download.zip> <out.sqlite>');
  process.exit(64);
}
if (sha256(zip) !== SOURCE.sha256) {
  throw new Error(
    `${zip} isn't the file this was built from. If USDA replaced it, check what changed, then update SOURCE.`,
  );
}

const json = execFileSync('unzip', ['-p', zip], { maxBuffer: 2 ** 29 }).toString('utf8');
const { SRLegacyFoods: foods } = JSON.parse(json) as { SRLegacyFoods: SourceFood[] };
const rows = foods.map(toFoodRow).filter((row) => row !== null);
writeFoods(output, rows);

const bytes = readFileSync(output).length;
// The same source and SQLite give the same bytes; a newer SQLite may not, so its version is recorded.
const manifest = {
  source: SOURCE,
  rows: rows.length,
  bytes,
  sha256: sha256(output),
  sqlite: process.versions.sqlite,
};
writeFileSync(output.replace(/\.sqlite$/, '.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `Wrote ${rows.length} foods (${foods.length - rows.length} without core macros skipped), ${bytes} bytes`,
);
