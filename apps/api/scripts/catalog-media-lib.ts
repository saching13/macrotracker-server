// Exercise media files: free-exercise-db's pictures (fetched from the pinned
// commit, checked against media-manifest.json) and the owner's own local
// media. Used by catalog-media.ts and its unit test. See
// fixtures/fitness/free-exercise-db/README.md and docs/fitness-server-plan.md.
//
// Downloads are untrusted data: the tarball is read in memory, only the
// paths the manifest names are taken from it, and every file is checked by
// hash and magic bytes and stored under a name this code makes (its sha256).
// Nothing in a download ever chooses a path on disk.
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  LOCAL_MEDIA_LICENSE,
  MEDIA_EXTENSIONS,
  MEDIA_MAX_BYTES,
  mediaExtensionType,
  MEDIA_ROLES,
  MediaFormatError,
  mediaKindOf,
  prepareMedia,
  type MediaRole,
} from '@macrotracker/shared';
import { z } from 'zod';
import type { LocalMediaEntry, LocalMediaIndex, MediaManifest } from '../src/services/catalog-media.js';
import type { SourceExercise } from './fit-catalog.js';

export const FREE_EXERCISE_DB = {
  repository: 'yuhonas/free-exercise-db',
  commit: '583f22e9361376e76762d4bb95129254717a6cb5',
  license: 'Unlicense',
} as const;

export const tarballUrl = (repository: string, commit: string) =>
  `https://codeload.github.com/${repository}/tar.gz/${commit}`;

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// ── tar ──

export interface TarEntry {
  path: string;
  data: Uint8Array;
}

function cstr(b: Uint8Array, from: number, n: number): string {
  let end = from;
  while (end < from + n && b[end] !== 0) end++;
  return new TextDecoder().decode(b.subarray(from, end));
}

function octal(b: Uint8Array, from: number, n: number): number {
  const s = cstr(b, from, n).trim();
  if (!/^[0-7]*$/.test(s)) throw new Error('tar: bad number');
  return s ? parseInt(s, 8) : 0;
}

/** pax extended header records (`<len> key=value\n`). */
function paxPath(data: Uint8Array): string | null {
  const text = new TextDecoder().decode(data);
  for (const line of text.split('\n')) {
    const m = /^\d+ path=(.*)$/.exec(line);
    if (m) return m[1]!;
  }
  return null;
}

/**
 * The regular files of an (uncompressed) ustar/pax archive, paths with their
 * first component (GitHub's `<repo>-<commit>/`) dropped. Links, directories
 * and anything else are skipped.
 */
export function* readTar(b: Uint8Array): Generator<TarEntry> {
  let pos = 0;
  let nextPath: string | null = null;
  while (pos + 512 <= b.length) {
    const h = b.subarray(pos, pos + 512);
    if (h.every((x) => x === 0)) return;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (sum !== octal(h, 148, 8)) throw new Error('tar: bad header checksum');
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156]!);
    const data = b.subarray(pos + 512, pos + 512 + size);
    if (data.length !== size) throw new Error('tar: truncated');
    pos += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      nextPath = paxPath(data);
      continue;
    }
    if (type === 'g') continue;
    const prefix = cstr(h, 345, 155);
    const name = nextPath ?? (prefix ? `${prefix}/${cstr(h, 0, 100)}` : cstr(h, 0, 100));
    nextPath = null;
    if (type !== '0' && type !== '\0') continue;
    const slash = name.indexOf('/');
    yield { path: slash >= 0 ? name.slice(slash + 1) : name, data };
  }
}

// ── free-exercise-db ──

/**
 * The manifest of every picture free-exercise-db's exercises name: the
 * repository's bytes (`source_sha256`) and what is stored and served
 * (metadata stripped: `sha256`).
 */
export function buildManifest(
  source: SourceExercise[],
  files: ReadonlyMap<string, Uint8Array>,
  pin: { repository: string; commit: string; license: string } = FREE_EXERCISE_DB,
): MediaManifest {
  const out: MediaManifest['files'] = [];
  for (const x of source) {
    for (const path of x.images ?? []) {
      const data = files.get(`exercises/${path}`);
      if (!data) throw new Error(`${x.id}: ${path} isn't in the download`);
      let prepared;
      try {
        prepared = prepareMedia(data);
      } catch (err) {
        if (err instanceof MediaFormatError) throw new Error(`${path}: ${err.message}`, { cause: err });
        throw err;
      }
      out.push({
        path,
        source_sha256: sha256(data),
        source_bytes: data.length,
        sha256: sha256(prepared.bytes),
        bytes: prepared.bytes.length,
        content_type: prepared.content_type,
        width: prepared.width,
        height: prepared.height,
      });
    }
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    source: 'free-exercise-db',
    repository: pin.repository,
    commit: pin.commit,
    license: pin.license,
    total_bytes: out.reduce((n, f) => n + f.bytes, 0),
    files: out,
  };
}

/** The manifest as committed: one line per file, so a diff shows which changed. */
export function manifestJson(m: MediaManifest): string {
  const { files, ...head } = m;
  const top = JSON.stringify(head, null, 2).slice(0, -2);
  return `${top},\n  "files": [\n${files.map((f) => `    ${JSON.stringify(f)}`).join(',\n')}\n  ]\n}\n`;
}

/** Whether the store holds this file (size checked; with `verify`, its hash too). */
export function isStored(store: string, hash: string, bytes: number, verify = false): boolean {
  const path = join(store, 'sha256', hash);
  try {
    const s = statSync(path);
    if (!s.isFile() || s.size !== bytes) return false;
    return !verify || sha256(readFileSync(path)) === hash;
  } catch {
    return false;
  }
}

/** The manifest's files the store lacks (or, with `verify`, holds with other bytes). */
export function missingFiles(store: string, manifest: MediaManifest, verify = false): MediaManifest['files'] {
  return manifest.files.filter((f) => !isStored(store, f.sha256, f.bytes, verify));
}

/** Writes a file under its hash: a temporary name, then renamed, so a half-written file never has it. */
export function storeFile(store: string, hash: string, bytes: Uint8Array): void {
  const dir = join(store, 'sha256');
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const part = join(dir, `${hash}.part`);
  writeFileSync(part, bytes, { mode: 0o644 });
  renameSync(part, join(dir, hash));
}

/**
 * Takes the manifest's files out of a downloaded archive, checking each
 * against both its hashes, and stores those `wanted`. Throws on the first
 * file that is missing or doesn't match (nothing unverified is stored).
 */
export function storeFromTar(
  store: string,
  tar: Uint8Array,
  wanted: MediaManifest['files'],
): { stored: number; bytes: number } {
  const want = new Map(wanted.map((f) => [`exercises/${f.path}`, f]));
  const found = new Map<string, Uint8Array>();
  for (const e of readTar(tar)) if (want.has(e.path)) found.set(e.path, e.data);
  const ready: [string, Uint8Array][] = [];
  for (const [path, f] of want) {
    const data = found.get(path);
    if (!data) throw new Error(`${f.path} isn't in the download`);
    if (sha256(data) !== f.source_sha256)
      throw new Error(`${f.path}: the download doesn't match the manifest`);
    const prepared = prepareMedia(data);
    if (sha256(prepared.bytes) !== f.sha256)
      throw new Error(`${f.path}: stripped bytes don't match the manifest`);
    ready.push([f.sha256, prepared.bytes]);
  }
  let bytes = 0;
  for (const [hash, b] of ready) {
    storeFile(store, hash, b);
    bytes += b.length;
  }
  return { stored: ready.length, bytes };
}

// ── The owner's local media ──

/** `<local dir>/manifest.json`, optional: who made each file and its license. */
export const localManifest = z
  .object({
    /** For every file without its own. */
    source: z.string().min(1).max(200).optional(),
    license: z.string().min(1).max(200).optional(),
    files: z
      .record(
        z.string(),
        z.object({
          source: z.string().min(1).max(200).optional(),
          license: z.string().min(1).max(200).optional(),
        }),
      )
      .optional(),
  })
  .strict();

export interface LocalScan {
  index: LocalMediaIndex;
  /** The bytes to store, by sha256. */
  files: Map<string, Uint8Array>;
}

const ROLE_SET = new Set<string>(MEDIA_ROLES);

/**
 * Reads the owner's media directory: `<catalog id>/<role>.<ext>` files (role
 * start, end or demo; ext jpg, jpeg, png, webp, gif, mp4 or webm) and an
 * optional manifest.json. Each file is checked by its magic bytes (it must be
 * what its extension says) and size, and JPEG and WebP lose their metadata.
 * Throws listing every problem; nothing is stored then.
 */
export function scanLocal(dir: string, catalogIds: ReadonlySet<string>): LocalScan {
  const errors: string[] = [];
  let manifest: z.infer<typeof localManifest> = {};
  const manifestPath = join(dir, 'manifest.json');
  try {
    const parsed = localManifest.safeParse(JSON.parse(readFileSync(manifestPath, 'utf8')));
    if (parsed.success) manifest = parsed.data;
    else
      errors.push(
        `manifest.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
  } catch (err) {
    if ((err as { code?: string }).code !== 'ENOENT') errors.push(`manifest.json: ${(err as Error).message}`);
  }

  const entries: LocalMediaEntry[] = [];
  const files = new Map<string, Uint8Array>();
  const named = new Set<string>();
  const visible = (name: string) => !name.startsWith('.');
  for (const id of readdirSync(dir).filter(visible).sort()) {
    if (id === 'manifest.json') continue;
    const sub = join(dir, id);
    if (!lstatSync(sub).isDirectory()) {
      errors.push(`${id}: expected a directory named by a catalog id`);
      continue;
    }
    if (!catalogIds.has(id)) {
      errors.push(`${id}: no catalog exercise has this id`);
      continue;
    }
    const roles = new Set<MediaRole>();
    for (const name of readdirSync(sub).filter(visible).sort()) {
      const rel = `${id}/${name}`;
      const m = /^([a-z]+)\.([a-z0-9]+)$/.exec(name);
      const role = m?.[1];
      const type = m ? mediaExtensionType(m[2]!) : undefined;
      if (!m || !role || !ROLE_SET.has(role) || !type) {
        errors.push(
          `${rel}: name it <role>.<ext>: role ${MEDIA_ROLES.join(', ')}; ext ${Object.keys(MEDIA_EXTENSIONS).join(', ')}`,
        );
        continue;
      }
      if (roles.has(role as MediaRole)) {
        errors.push(`${rel}: ${id} already has a ${role} file`);
        continue;
      }
      roles.add(role as MediaRole);
      named.add(rel);
      const path = join(sub, name);
      const st = lstatSync(path);
      // No links: they could reach outside the directory.
      if (!st.isFile()) {
        errors.push(`${rel}: not a regular file`);
        continue;
      }
      const kind = mediaKindOf(type);
      if (st.size > MEDIA_MAX_BYTES[kind]) {
        errors.push(`${rel}: larger than ${MEDIA_MAX_BYTES[kind]} bytes`);
        continue;
      }
      let prepared;
      try {
        prepared = prepareMedia(readFileSync(path));
      } catch (err) {
        if (!(err instanceof MediaFormatError)) throw err;
        errors.push(`${rel}: ${err.message}`);
        continue;
      }
      if (prepared.content_type !== type) {
        errors.push(`${rel}: the file is ${prepared.content_type}, not what .${m[2]} says`);
        continue;
      }
      const hash = sha256(prepared.bytes);
      files.set(hash, prepared.bytes);
      const own = manifest.files?.[rel];
      entries.push({
        catalog_id: id,
        kind,
        role: role as MediaRole,
        sha256: hash,
        content_type: prepared.content_type,
        width: prepared.width,
        height: prepared.height,
        bytes: prepared.bytes.length,
        source: 'local',
        license: own?.license ?? manifest.license ?? LOCAL_MEDIA_LICENSE,
        attribution: own?.source ?? manifest.source ?? null,
        path: rel,
      });
    }
  }
  for (const rel of Object.keys(manifest.files ?? {})) {
    if (!named.has(rel)) errors.push(`manifest.json names ${rel}, which isn't there`);
  }
  if (errors.length > 0) throw new LocalMediaError(errors);
  return { index: { version: 1, entries }, files };
}

export class LocalMediaError extends Error {
  constructor(readonly problems: string[]) {
    super(`local media:\n  ${problems.join('\n  ')}`);
    this.name = 'LocalMediaError';
  }
}

/** Stores the scanned files and replaces local.json (atomically). */
export function writeLocal(store: string, scan: LocalScan): void {
  mkdirSync(store, { recursive: true, mode: 0o755 });
  for (const [hash, bytes] of scan.files) {
    if (!isStored(store, hash, bytes.length, true)) storeFile(store, hash, bytes);
  }
  const part = join(store, 'local.json.part');
  writeFileSync(part, JSON.stringify(scan.index, null, 2) + '\n', { mode: 0o644 });
  renameSync(part, join(store, 'local.json'));
}
