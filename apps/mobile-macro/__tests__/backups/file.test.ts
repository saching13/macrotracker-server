import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { backup } from '@macrotracker/shared';
import { fileName, isLocked, MAX_BYTES, openFile, packFile } from '../../src/backups/file';
import { lock, unlock, WrongPassword } from '../../src/backups/password';
import { Canceled, steps } from '../../src/backups/steps';

/* The file itself: gzip, the password, and everything that can be wrong with one. */

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(__dirname, '../../../../fixtures/switch', name)));
/** `testPassword` in scripts/switch_fixtures_test.dart. */
const PASSWORD = 'correct horse 42 é';
const go = steps();
const rows = JSON.parse(
  readFileSync(join(__dirname, '../../../../fixtures/switch/old-app-rows.json'), 'utf8'),
) as object;
const text = Buffer.from(fixture('old-app.json')).toString();
const plain = (json: string) => new Uint8Array(Buffer.from(json));

describe('the old app’s files', () => {
  it.each(['old-app.json.gz', 'old-app.json'])('%s opens to its rows', async (name) => {
    expect(isLocked(fixture(name))).toBe(false);
    expect((await openFile(fixture(name), null, go)).tables).toEqual(rows);
  });

  it('and the one with a password, which has a letter outside ASCII', async () => {
    const bytes = fixture('old-app.json.gz.enc');
    expect(isLocked(bytes)).toBe(true);
    expect((await openFile(bytes, PASSWORD, go)).tables).toEqual(rows);
  });
});

it('a packed file is ordinary gzip, and opens again', async () => {
  const b = backup.readBackup(text);
  const packed = await packFile(b, null, go);
  expect(JSON.parse(gunzipSync(packed).toString())).toEqual(JSON.parse(text));
  expect(await openFile(packed, null, go)).toEqual(b);
  // The same data makes the same file.
  expect(await packFile(b, null, go)).toEqual(packed);
});

it('with a password it’s as the old app makes it, by Node’s own AES and PBKDF2', async () => {
  const b = backup.readBackup(text);
  const file = Buffer.from(await packFile(b, PASSWORD, go));
  const [magic, salt, nonce] = [file.subarray(0, 21), file.subarray(21, 37), file.subarray(37, 49)];
  expect(magic.toString()).toBe('[MACROTRACKER_ENC_V1]');
  const aes = createDecipheriv('aes-256-gcm', pbkdf2Sync(PASSWORD, salt, 100_000, 32, 'sha256'), nonce);
  aes.setAuthTag(file.subarray(-16));
  const clear = Buffer.concat([aes.update(file.subarray(49, -16)), aes.final()]);
  expect(JSON.parse(gunzipSync(clear).toString())).toEqual(JSON.parse(text));
  expect(await openFile(new Uint8Array(file), PASSWORD, go)).toEqual(b);
  const again = Buffer.from(await packFile(b, PASSWORD, go));
  expect(again.subarray(21, 49)).not.toEqual(file.subarray(21, 49)); // another salt and nonce each time
});

it('a wrong password is told from a file that isn’t whole', async () => {
  const bytes = fixture('old-app.json.gz.enc');
  await expect(openFile(bytes, 'correct horse 42 e', go)).rejects.toThrow(WrongPassword);
  await expect(openFile(bytes.slice(0, 60), PASSWORD, go)).rejects.toMatchObject({ code: 'damaged' });
  // One changed byte: nothing of it is used.
  const changed = bytes.slice();
  changed[200]! ^= 1;
  await expect(openFile(changed, PASSWORD, go)).rejects.toThrow(WrongPassword);
});

describe('files that can’t be read', () => {
  const gz = fixture('old-app.json.gz');
  const code = (bytes: Uint8Array) =>
    openFile(bytes, null, go).then(
      () => 'read',
      (e: backup.BackupError) => e.code,
    );
  /** The same gzip with one digit of its data changed, and the checksum of what it was. */
  const altered = () => {
    const other = gzipSync(
      text.replace('"kcal":640.0', '"kcal":940.0').replace('"kcal":640,', '"kcal":940,'),
    );
    Buffer.from(gz).copy(other, other.length - 8, gz.length - 8);
    return new Uint8Array(other);
  };
  const version = (n: number) => plain(text.replace(/"schema_version":\s*11/, `"schema_version":${n}`));

  it.each([
    ['nothing', () => new Uint8Array(), 'not-a-backup'],
    [
      'a photo renamed',
      () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(5000).fill(7)]),
      'not-a-backup',
    ],
    ['a zip', () => zipSync({ 'backup.json': strToU8(text) }), 'not-a-backup'],
    ['other JSON', () => plain('{"days":[]}'), 'not-a-backup'],
    ['other JSON in gzip', () => new Uint8Array(gzipSync('[1,2]')), 'not-a-backup'],
    ['gzip cut short', () => gz.slice(0, gz.length - 500), 'damaged'],
    ['gzip without its last byte', () => gz.slice(0, -1), 'damaged'],
    ['gzip cut in its header', () => gz.slice(0, 5), 'damaged'],
    ['plain JSON cut short', () => plain(text.slice(0, 3000)), 'damaged'],
    ['a digit changed inside gzip', altered, 'damaged'],
    [
      'plain JSON with bytes that aren’t text',
      () => new Uint8Array([...plain(text.slice(0, 40)), 0xff]),
      'damaged',
    ],
    ['schema 10', () => version(10), 'older'],
    ['schema 12', () => version(12), 'newer'],
  ] as [string, () => Uint8Array, string][])('%s', async (_what, bytes, expected) => {
    expect(await code(bytes())).toBe(expected);
  });

  it('one that unpacks to more than there’s room for stops on the way', async () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(MAX_BYTES + 1, ' ')));
    expect(bomb.length).toBeLessThan(200_000);
    await expect(openFile(bomb, null, go)).rejects.toThrow('This file is too large once it’s unpacked.');
  });
});

describe('the work on a password', () => {
  it('lets the screen draw, says how far it is, and stops when canceled', async () => {
    const control = new AbortController();
    const seen: number[] = [];
    let turns = 0;
    const turn = setInterval(() => turns++, 1);
    const run = lock(new Uint8Array(3), 'a password', steps(control.signal, 1), (share) => {
      seen.push(share);
      if (share > 0.2) control.abort();
    });
    await expect(run).rejects.toThrow(Canceled);
    clearInterval(turn);
    expect(turns).toBeGreaterThan(2);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBeLessThan(0.9);
  });

  it('opens what it locked, however short', async () => {
    const some = new Uint8Array([1, 2, 3]);
    expect(await unlock(await lock(some, 'p', go), 'p', go)).toEqual(some);
  });
});

it('names a file as the old app does, in UTC', () => {
  const at = new Date('2026-01-30T07:08:09.123Z');
  expect(fileName(at, false)).toBe('macrotracker_backup_20260130_070809.json.gz');
  expect(fileName(at, true)).toBe('macrotracker_backup_20260130_070809.json.gz.enc');
});
