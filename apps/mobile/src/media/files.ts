/**
 * Where the phone keeps exercise media (the catalog's pictures): one file per
 * sha256, downloaded the first time it's shown and kept for offline use, up to
 * a size cap (MediaCache evicts the least recently shown). Never bundled. The
 * app's document directory on the phone (files.device.ts); memory in tests.
 */
export interface MediaFiles {
  has(sha256: string): boolean;
  write(sha256: string, bytes: Uint8Array): Promise<void>;
  remove(sha256: string): void;
  /** Every stored file and its size. */
  list(): { sha256: string; bytes: number }[];
  /** A `file://` URI for <Image>, or null when there's no such file. */
  uri(sha256: string): string | null;
  /** When each file was last shown (ms), as last saved; null when never saved. */
  readUsage(): Promise<Record<string, number> | null>;
  writeUsage(usage: Record<string, number>): Promise<void>;
}

export { hex, isSha256, type Sha256 } from '@macrotracker/mobile-photos/core';
