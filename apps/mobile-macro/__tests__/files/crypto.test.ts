import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';

/* The libraries for a file with a password, against Node's own. */

it('derive and encrypt as every other AES-256-GCM with PBKDF2 does', () => {
  const [salt, nonce] = [new Uint8Array(16).fill(3), new Uint8Array(12).fill(5)];
  const key = pbkdf2(sha256, 'a password é', salt, { c: 1000, dkLen: 32 });
  expect(Buffer.from(key).toString('hex')).toBe(
    pbkdf2Sync('a password é', salt, 1000, 32, 'sha256').toString('hex'),
  );
  const text = gzipSync(strToU8('{"made":"up"}'));
  const node = createCipheriv('aes-256-gcm', key, nonce);
  const theirs = Buffer.concat([node.update(text), node.final(), node.getAuthTag()]);
  const ours = gcm(key, nonce).encrypt(text);
  expect(Buffer.from(ours).toString('hex')).toBe(theirs.toString('hex'));
  expect(strFromU8(gunzipSync(gcm(key, nonce).decrypt(ours)))).toBe('{"made":"up"}');
});
