// Writes the fit_catalog seed migration from the vendored free-exercise-db
// (see fixtures/fitness/free-exercise-db/README.md).
// Usage: tsx scripts/gen-fit-catalog.ts <migration.sql>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mediaManifest } from '../src/services/catalog-media.js';
import { buildCatalog, catalogSql, type SourceExercise } from './fit-catalog.js';

const out = process.argv[2];
if (!out) throw new Error('usage: tsx scripts/gen-fit-catalog.ts <migration.sql>');
const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/fitness/free-exercise-db/${name}`, import.meta.url));
const manifest = mediaManifest.parse(JSON.parse(readFileSync(fixture('media-manifest.json'), 'utf8')));
const catalog = buildCatalog(
  JSON.parse(readFileSync(fixture('exercises.json'), 'utf8')) as SourceExercise[],
  manifest,
);
writeFileSync(out, catalogSql(catalog));
const aliases = catalog.reduce((n, x) => n + x.aliases.length, 0);
const media = catalog.reduce((n, x) => n + x.media.length, 0);
console.log(`wrote ${out}: ${catalog.length} exercises, ${aliases} aliases, ${media} media`);
