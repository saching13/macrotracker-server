import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { type PhotoFiles, type Sha256, hex, isSha256 } from './files';

/*
 * The phone's side of photo storage: files under the app's document
 * directory (`photos/<sha256>`), which the system doesn't clear, and sha256
 * through expo-crypto.
 */

const dir = () => new Directory(Paths.document, 'photos');

const PART = '.part';

function file(sha256: string): File {
  // The name is always a hash: nothing else can reach the path.
  if (!isSha256(sha256)) throw new Error('not a photo hash');
  return new File(dir(), sha256);
}

export const deviceFiles: PhotoFiles = {
  has: (sha) => file(sha).exists,
  read: async (sha) => {
    const f = file(sha);
    return f.exists ? f.bytes() : null;
  },
  write: async (sha, bytes) => {
    const d = dir();
    if (!d.exists) d.create({ intermediates: true });
    const f = file(sha);
    // Written under a temporary name and moved, so a half-written file never has the hash's name.
    const part = new File(d, sha + PART);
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
      .map((e) => e.name)
      .filter(isSha256);
  },
  sweep: () => {
    const d = dir();
    if (!d.exists) return;
    for (const f of d.list()) if (f.name.endsWith(PART)) f.delete();
  },
  uri: (sha) => {
    const f = file(sha);
    return f.exists ? f.uri : null;
  },
};

export const deviceSha256: Sha256 = async (bytes) =>
  hex(await digest(CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>));
