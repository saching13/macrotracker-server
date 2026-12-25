import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';

/* Node's cryptography in place of the phone's: `expo-crypto`, and modules/password-key. */

const bytes = (b: Uint8Array) => new Uint8Array(b);
const [NONCE, TAG] = [12, 16];

class AESEncryptionKey {
  private constructor(readonly raw: Uint8Array) {}
  static import = async (raw: Uint8Array) => new AESEncryptionKey(bytes(raw));
}

class AESSealedData {
  private constructor(readonly all: Uint8Array) {}
  static fromCombined = (all: Uint8Array) => new AESSealedData(bytes(all));
  combined = async () => bytes(this.all);
}

export const expoCrypto = {
  randomUUID: () => randomUUID(),
  getRandomBytes: (n: number) => bytes(randomBytes(n)),
  AESEncryptionKey,
  AESSealedData,
  async aesEncryptAsync(clear: Uint8Array, key: AESEncryptionKey) {
    const nonce = randomBytes(NONCE);
    const aes = createCipheriv('aes-256-gcm', key.raw, nonce);
    return AESSealedData.fromCombined(
      Buffer.concat([nonce, aes.update(clear), aes.final(), aes.getAuthTag()]),
    );
  },
  async aesDecryptAsync({ all }: AESSealedData, key: AESEncryptionKey) {
    const aes = createDecipheriv('aes-256-gcm', key.raw, all.subarray(0, NONCE));
    aes.setAuthTag(all.subarray(-TAG));
    return bytes(Buffer.concat([aes.update(all.subarray(NONCE, -TAG)), aes.final()]));
  },
};

export const derive = async (password: Uint8Array, salt: Uint8Array, rounds: number) =>
  bytes(pbkdf2Sync(password, salt, rounds, 32, 'sha256'));
