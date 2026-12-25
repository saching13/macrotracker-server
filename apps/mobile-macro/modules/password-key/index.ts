import { requireNativeModule } from 'expo';

const native = requireNativeModule<{
  derive: (password: Uint8Array, salt: Uint8Array, rounds: number) => Promise<Uint8Array>;
}>('PasswordKey');

/**
 * A 32-byte key from a password: PBKDF2-HMAC-SHA256, by the phone itself. In
 * JavaScript, the 100,000 rounds of a backup take many seconds.
 */
export const derive = (password: Uint8Array, salt: Uint8Array, rounds: number): Promise<Uint8Array> =>
  native.derive(password, salt, rounds);
