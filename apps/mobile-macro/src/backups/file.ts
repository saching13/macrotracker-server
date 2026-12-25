import { backup } from '@macrotracker/shared';
import { Gunzip, Gzip } from 'fflate';
import { FileError } from '../files/pick';
import { lock, LOCKED_MIN, MAGIC, unlock } from './password';
import type { Pause } from './steps';

/*
 * A backup as a file: JSON in gzip, then the password (password.ts). Reading
 * also takes plain JSON, as the old app does. Nothing here changes any data.
 */

/** Of the file, and of what's in it once unpacked. Ten years of diary is about 20 MB. */
export const MAX_BYTES = 60_000_000;
const STEP = 32_768;

const starts = (bytes: Uint8Array, with_: Uint8Array) => with_.every((b, i) => bytes[i] === b);
const GZIP = new Uint8Array([0x1f, 0x8b]);

export const isLocked = (bytes: Uint8Array): boolean => starts(bytes, MAGIC);

/** `macrotracker_backup_20260130_070809.json.gz`, by the time in UTC, as the old app names it. */
export function fileName(at: Date, locked: boolean): string {
  const [day, time] = at.toISOString().slice(0, 19).replace(/[-:]/g, '').split('T');
  return `macrotracker_backup_${day}_${time}.json.gz${locked ? '.enc' : ''}`;
}

export async function packFile(
  b: backup.Backup,
  password: string | null,
  pause: Pause,
  onProgress?: (share: number) => void,
): Promise<Uint8Array> {
  const json = new TextEncoder().encode(backup.backupJson(b));
  await pause();
  const parts: Uint8Array[] = [];
  // No time in it: the same data makes the same file.
  const gzip = new Gzip({ mtime: 0 }, (part) => void parts.push(part));
  for (let at = 0; at < json.length; at += STEP) {
    gzip.push(json.subarray(at, at + STEP), at + STEP >= json.length);
    await pause();
  }
  const packed = joined(parts);
  return password === null ? packed : lock(packed, password, pause, onProgress);
}

/** Throws a BackupError, a FileError (too large) or WrongPassword. `password` is for a locked file only. */
export async function openFile(
  bytes: Uint8Array,
  password: string | null,
  pause: Pause,
  onProgress?: (share: number) => void,
): Promise<backup.Backup> {
  let clear = bytes;
  if (isLocked(bytes)) {
    if (bytes.length < LOCKED_MIN) throw new backup.BackupError('damaged');
    clear = await unlock(bytes, password ?? '', pause, onProgress);
  }
  const json = await textOf(clear, pause);
  await pause();
  return backup.readBackup(json);
}

async function textOf(bytes: Uint8Array, pause: Pause): Promise<string> {
  if (starts(bytes, GZIP)) return gunzip(bytes, pause);
  // Not even the start of JSON: a photo, say. Otherwise damage shows as what isn't text.
  if (!/^\uFEFF?\s*\{/.test(new TextDecoder().decode(bytes.subarray(0, 64)))) {
    throw new backup.BackupError('not-a-backup');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new backup.BackupError('damaged');
  }
}

async function gunzip(bytes: Uint8Array, pause: Pause): Promise<string> {
  const tooLarge = new FileError('This file is too large once it’s unpacked.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let size = 0;
  let crc = -1;
  const unzip = new Gunzip((part, final) => {
    size += part.length;
    if (size > MAX_BYTES) throw tooLarge;
    crc = crc32(part, crc);
    text += decoder.decode(part, { stream: !final });
  });
  for (let at = 0; at < bytes.length; at += STEP) {
    try {
      unzip.push(bytes.subarray(at, at + STEP), at + STEP >= bytes.length);
    } catch (e) {
      throw e === tooLarge ? e : new backup.BackupError('damaged');
    }
    await pause();
  }
  // gzip ends with a checksum and the size, which the library leaves unchecked: without this,
  // a file with a few changed bytes could still read as a backup with other numbers.
  const end = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const whole =
    bytes.length >= 18 &&
    end.getUint32(bytes.length - 8, true) === ~crc >>> 0 &&
    end.getUint32(bytes.length - 4, true) === size;
  if (!whole) throw new backup.BackupError('damaged');
  return text;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

/** Starts from -1; the checksum is what it ends with, inverted. */
function crc32(bytes: Uint8Array, from: number): number {
  let c = from;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return c;
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
