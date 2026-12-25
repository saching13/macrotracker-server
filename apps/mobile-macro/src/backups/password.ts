import {
  aesDecryptAsync,
  AESEncryptionKey,
  aesEncryptAsync,
  AESSealedData,
  getRandomBytes,
} from 'expo-crypto';
import { derive } from '../../modules/password-key';

/*
 * A file with a password, as the old app's `backup_encryptor.dart` makes it:
 * MAGIC | salt (16) | nonce (12) | ciphertext | tag (16), AES-256-GCM with a
 * key from PBKDF2-HMAC-SHA256. The phone does the work, off the screen's
 * thread. Neither the password nor the key is kept.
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

export async function lock(clear: Uint8Array, password: string): Promise<Uint8Array> {
  const salt = getRandomBytes(SALT);
  const sealed = await aesEncryptAsync(clear, await keyFor(password, salt), { nonce: { length: NONCE } });
  const rest = await sealed.combined(); // nonce | ciphertext | tag
  const out = new Uint8Array(MAGIC.length + SALT + rest.length);
  out.set(MAGIC);
  out.set(salt, MAGIC.length);
  out.set(rest, MAGIC.length + SALT);
  return out;
}

/** `bytes` is at least `LOCKED_MIN` long and starts with `MAGIC`. */
export async function unlock(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const key = await keyFor(password, bytes.slice(MAGIC.length, MAGIC.length + SALT));
  const sealed = AESSealedData.fromCombined(bytes.slice(MAGIC.length + SALT), {
    ivLength: NONCE,
    tagLength: TAG,
  });
  try {
    return await aesDecryptAsync(sealed, key);
  } catch {
    throw new WrongPassword();
  }
}

async function keyFor(password: string, salt: Uint8Array): Promise<AESEncryptionKey> {
  const bytes = await derive(new TextEncoder().encode(password), salt, ROUNDS);
  try {
    return await AESEncryptionKey.import(bytes);
  } finally {
    bytes.fill(0);
  }
}
