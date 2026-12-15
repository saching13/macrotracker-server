import type { ExerciseMedia } from '@macrotracker/shared';
import type { MediaFiles } from '../src/media/files';
import type { MediaTransport } from '../src/media/transport';
import { sha256Sync } from './photos';

/** Exercise media files in memory. */
export class MemoryMediaFiles implements MediaFiles {
  readonly map = new Map<string, Uint8Array>();
  usage: Record<string, number> | null = null;
  has = (sha: string) => this.map.has(sha);
  write = async (sha: string, b: Uint8Array) => {
    this.map.set(sha, b);
  };
  remove = (sha: string) => {
    this.map.delete(sha);
  };
  list = () => [...this.map].map(([sha256, b]) => ({ sha256, bytes: b.length }));
  uri = (sha: string) => (this.map.has(sha) ? `file:///exercise-media/${sha}` : null);
  readUsage = async () => this.usage;
  writeUsage = async (u: Record<string, number>) => {
    this.usage = { ...u };
  };
}

/** The media route: files by sha256; 404 for the rest; `offline` throws. */
export class FakeMediaServer implements MediaTransport {
  readonly stored = new Map<string, Uint8Array>();
  readonly calls: string[] = [];
  offline = false;
  async download(sha: string) {
    this.calls.push(sha.slice(0, 8));
    if (this.offline) throw new Error('offline');
    return this.stored.get(sha) ?? null;
  }
  add(bytes: Uint8Array): string {
    const sha = sha256Sync(bytes);
    this.stored.set(sha, bytes);
    return sha;
  }
}

/** A picture of `size` bytes (its content only matters for its hash). */
export const picture = (seed: number, size = 100) =>
  Uint8Array.from({ length: size }, (_, i) => (i * 7 + seed) & 0xff);

export function mediaEntry(
  sha256: string,
  role: ExerciseMedia['role'],
  extra: Partial<ExerciseMedia> = {},
): ExerciseMedia {
  return {
    kind: 'image',
    role,
    sha256,
    content_type: 'image/jpeg',
    width: 850,
    height: 567,
    bytes: 100,
    source: 'free-exercise-db',
    license: 'Unlicense',
    attribution: null,
    path: `X/${role}.jpg`,
    ...extra,
  };
}
