import { gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getRandomBytes } from 'expo-crypto';
import type { Pause } from './steps';

/*
 * A file with a password, as the old app's `backup_encryptor.dart` makes it:
 * MAGIC | salt (16) | nonce (12) | ciphertext | tag (16), AES-256-GCM with a
 * key from PBKDF2-HMAC-SHA256. Neither the password nor the key is kept.
 */

export const MAGIC = new TextEncoder().encode('[MACROTRACKER_ENC_V1]');
const SALT = 16;
const NONCE = 12;
const TAG = 16;
/** The shortest a locked file can be. */
export const LOCKED_MIN = MAGIC.length + SALT + NONCE + TAG;
const ROUNDS = 100_000;

/** The tag doesn't fit: another password, or the file was changed. */
export class WrongPassword extends Error {
  override readonly name = 'WrongPassword';
}

export async function lock(
  clear: Uint8Array,
  password: string,
  pause: Pause,
  onProgress?: (share: number) => void,
): Promise<Uint8Array> {
  const salt = getRandomBytes(SALT);
  const nonce = getRandomBytes(NONCE);
  const key = await deriveKey(password, salt, pause, onProgress);
  const sealed = gcm(key, nonce).encrypt(clear);
  key.fill(0);
  const out = new Uint8Array(MAGIC.length + SALT + NONCE + sealed.length);
  let at = 0;
  for (const part of [MAGIC, salt, nonce, sealed]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** `bytes` is at least `LOCKED_MIN` long and starts with `MAGIC`. */
export async function unlock(
  bytes: Uint8Array,
  password: string,
  pause: Pause,
  onProgress?: (share: number) => void,
): Promise<Uint8Array> {
  const salt = bytes.subarray(MAGIC.length, MAGIC.length + SALT);
  const nonce = bytes.subarray(MAGIC.length + SALT, MAGIC.length + SALT + NONCE);
  const key = await deriveKey(password, salt, pause, onProgress);
  try {
    return gcm(key, nonce).decrypt(bytes.subarray(MAGIC.length + SALT + NONCE));
  } catch {
    throw new WrongPassword();
  } finally {
    key.fill(0);
  }
}

/**
 * PBKDF2 for a key as long as one hash. The library's own never lets the
 * screen draw (its async one only waits for promises).
 */
async function deriveKey(
  password: string,
  salt: Uint8Array,
  pause: Pause,
  onProgress?: (share: number) => void,
): Promise<Uint8Array> {
  const { iHash: inner, oHash: outer } = hmac.create(sha256, new TextEncoder().encode(password));
  const work = outer._cloneInto();
  const u = new Uint8Array(32);
  inner
    ._cloneInto(work)
    .update(salt)
    .update(new Uint8Array([0, 0, 0, 1]))
    .digestInto(u);
  outer._cloneInto(work).update(u).digestInto(u);
  const key = u.slice();
  for (let i = 1; i < ROUNDS; i++) {
    inner._cloneInto(work).update(u).digestInto(u);
    outer._cloneInto(work).update(u).digestInto(u);
    for (let b = 0; b < 32; b++) key[b]! ^= u[b]!;
    if (i % 250 === 0) {
      await pause();
      if (i % 2500 === 0) onProgress?.(i / ROUNDS);
    }
  }
  return key;
}
