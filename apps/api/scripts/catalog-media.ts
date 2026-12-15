// Exercise media files (see catalog-media-lib.ts). Run by make:
//   tsx scripts/catalog-media.ts fetch <store> [--verify]   make catalog-media
//   tsx scripts/catalog-media.ts local <dir> <store>        make catalog-media-local
//   tsx scripts/catalog-media.ts manifest <out.json>        rewrite media-manifest.json (maintainers)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { mediaManifest } from '../src/services/catalog-media.js';
import {
  buildManifest,
  manifestJson,
  FREE_EXERCISE_DB,
  LocalMediaError,
  missingFiles,
  readTar,
  scanLocal,
  storeFromTar,
  tarballUrl,
  writeLocal,
} from './catalog-media-lib.js';
import type { SourceExercise } from './fit-catalog.js';

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/fitness/free-exercise-db/${name}`, import.meta.url));
const source = () => JSON.parse(readFileSync(fixture('exercises.json'), 'utf8')) as SourceExercise[];
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

/** The archive at the pinned commit, gunzipped, in memory. */
async function download(repository: string, commit: string): Promise<Uint8Array> {
  const url = tarballUrl(repository, commit);
  console.log(`downloading ${url}`);
  const res = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  const gz = new Uint8Array(await res.arrayBuffer());
  // Far more than the archive is (about 100 MB): a cap on a misbehaving answer.
  return gunzipSync(gz, { maxOutputLength: 1024 * 1024 * 1024 });
}

async function main(argv: string[]): Promise<void> {
  const [cmd, ...args] = argv;
  if (cmd === 'fetch' && args[0]) {
    const store = args[0];
    const manifest = mediaManifest.parse(JSON.parse(readFileSync(fixture('media-manifest.json'), 'utf8')));
    const missing = missingFiles(store, manifest, args.includes('--verify'));
    if (missing.length === 0) {
      console.log(`up to date: ${manifest.files.length} files, ${mb(manifest.total_bytes)}`);
      return;
    }
    console.log(`${missing.length} of ${manifest.files.length} files to fetch`);
    const tar = await download(manifest.repository, manifest.commit);
    const { stored, bytes } = storeFromTar(store, tar, missing);
    console.log(`stored ${stored} files (${mb(bytes)}) in ${store}`);
    return;
  }
  if (cmd === 'local' && args[0] && args[1]) {
    const ids = new Set(source().map((x) => x.id));
    try {
      const scan = scanLocal(args[0], ids);
      writeLocal(args[1], scan);
      console.log(`registered ${scan.index.entries.length} local media files`);
    } catch (err) {
      if (err instanceof LocalMediaError) {
        console.error(err.message);
        process.exit(1);
      }
      throw err;
    }
    return;
  }
  if (cmd === 'manifest' && args[0]) {
    const tar = await download(FREE_EXERCISE_DB.repository, FREE_EXERCISE_DB.commit);
    const files = new Map<string, Uint8Array>();
    for (const e of readTar(tar)) if (e.path.startsWith('exercises/')) files.set(e.path, e.data);
    const manifest = buildManifest(source(), files);
    writeFileSync(args[0], manifestJson(manifest));
    console.log(`wrote ${args[0]}: ${manifest.files.length} files, ${mb(manifest.total_bytes)}`);
    return;
  }
  console.error(
    'usage: catalog-media.ts fetch <store> [--verify] | local <dir> <store> | manifest <out.json>',
  );
  process.exit(2);
}

await main(process.argv.slice(2));
