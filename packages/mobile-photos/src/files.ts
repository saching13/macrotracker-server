/**
 * Where the phone keeps photo images: one file per image, named by the
 * sha256 of its (metadata-free) bytes, so the same image is stored once and
 * a download can be checked against its name. The app's document directory
 * on the phone (files.device.ts); memory in tests.
 */
export interface PhotoFiles {
  has(sha256: string): boolean;
  /** The bytes, or null when there's no such file. */
  read(sha256: string): Promise<Uint8Array | null>;
  write(sha256: string, bytes: Uint8Array): Promise<void>;
  remove(sha256: string): void;
  /** The hashes of every stored image. */
  list(): string[];
  /** Removes what's left of images whose writing was cut short. Only before anything is written. */
  sweep?(): void;
  /** A `file://` URI for <Image>, or null when there's no such file. */
  uri(sha256: string): string | null;
}

export const isSha256 = (s: string) => /^[0-9a-f]{64}$/.test(s);

/** Lowercase hex of a digest. */
export function hex(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

/** The sha256 of some bytes as lowercase hex (expo-crypto on the phone, node:crypto in tests). */
export type Sha256 = (bytes: Uint8Array) => Promise<string>;

/**
 * Images no photo row names and no upload is waiting for (their photos were
 * deleted, here or on another device): safe to remove.
 */
export function orphanFiles(
  stored: readonly string[],
  rows: readonly { blob_sha256: string }[],
  queued: ReadonlySet<string>,
): string[] {
  const named = new Set(rows.map((r) => r.blob_sha256));
  return stored.filter((sha) => !named.has(sha) && !queued.has(sha));
}
