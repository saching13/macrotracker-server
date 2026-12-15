import { Directory, File, Paths } from 'expo-file-system';
import { isSha256, type MediaFiles } from './files';

/*
 * The phone's exercise media files: `exercise-media/<sha256>` under the app's
 * document directory (the system doesn't clear it, so pictures stay offline),
 * plus `exercise-media/usage.json` for eviction.
 */

const dir = () => new Directory(Paths.document, 'exercise-media');

function file(sha256: string): File {
  // The name is always a hash: nothing else can reach the path.
  if (!isSha256(sha256)) throw new Error('not a media hash');
  return new File(dir(), sha256);
}

function ensureDir(): Directory {
  const d = dir();
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

export const deviceMediaFiles: MediaFiles = {
  has: (sha) => file(sha).exists,
  write: async (sha, bytes) => {
    const d = ensureDir();
    const f = file(sha);
    // Written under a temporary name and moved, so a half-written file never has the hash's name.
    const part = new File(d, `${sha}.part`);
    if (part.exists) part.delete();
    part.create();
    await part.write(bytes);
    if (f.exists) f.delete();
    await part.move(f);
  },
  remove: (sha) => {
    const f = file(sha);
    if (f.exists) f.delete();
  },
  list: () => {
    const d = dir();
    if (!d.exists) return [];
    return d
      .list()
      .filter((e): e is File => e instanceof File && isSha256(e.name))
      .map((f) => ({ sha256: f.name, bytes: f.size ?? 0 }));
  },
  uri: (sha) => {
    const f = file(sha);
    return f.exists ? f.uri : null;
  },
  readUsage: async () => {
    const f = new File(dir(), 'usage.json');
    if (!f.exists) return null;
    try {
      return JSON.parse(await f.text()) as Record<string, number>;
    } catch {
      return null;
    }
  },
  writeUsage: async (usage) => {
    const f = new File(ensureDir(), 'usage.json');
    if (!f.exists) f.create();
    await f.write(JSON.stringify(usage));
  },
};
