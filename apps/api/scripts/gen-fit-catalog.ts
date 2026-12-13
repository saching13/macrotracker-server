// Writes the fit_catalog seed migration from the vendored free-exercise-db
// (see fixtures/fitness/free-exercise-db/README.md).
// Usage: tsx scripts/gen-fit-catalog.ts <migration.sql>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCatalog, catalogSql, type SourceExercise } from './fit-catalog.js';

const out = process.argv[2];
if (!out) throw new Error('usage: tsx scripts/gen-fit-catalog.ts <migration.sql>');
const src = fileURLToPath(
  new URL('../../../fixtures/fitness/free-exercise-db/exercises.json', import.meta.url),
);
const catalog = buildCatalog(JSON.parse(readFileSync(src, 'utf8')) as SourceExercise[]);
writeFileSync(out, catalogSql(catalog));
const aliases = catalog.reduce((n, x) => n + x.aliases.length, 0);
console.log(`wrote ${out}: ${catalog.length} exercises, ${aliases} aliases`);
