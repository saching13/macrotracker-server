import { Platform } from 'react-native';
import { strToU8, Zip, ZipDeflate, zipSync } from 'fflate';
import { FileError, pickFile, unzipText } from '../../src/files/pick';

/* Files from the system's picker, and the text parts of a zip. Everything in them is made up. */

const mockFile = {
  name: 'export.csv',
  size: 3 as number | null,
  bytes: jest.fn(async () => new Uint8Array([1, 2, 3])),
  delete: jest.fn(),
};
let mockCanceled = false;
jest.mock('expo-file-system', () => ({
  File: {
    pickFileAsync: async () =>
      mockCanceled ? { result: null, canceled: true } : { result: mockFile, canceled: false },
  },
}));

const os = Platform.OS;
beforeEach(() => {
  mockCanceled = false;
  mockFile.size = 3;
  mockFile.bytes.mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]));
  mockFile.delete.mockReset();
});
afterEach(() => void (Platform.OS = os));

describe('pickFile', () => {
  it('gives the name and the bytes, and deletes the copy iOS made', async () => {
    expect(await pickFile({ maxBytes: 3 })).toEqual({
      name: 'export.csv',
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(mockFile.delete).toHaveBeenCalledTimes(1);
  });

  it('never deletes on Android, where it’s the person’s own file', async () => {
    Platform.OS = 'android';
    await pickFile({ maxBytes: 3 });
    expect(mockFile.delete).not.toHaveBeenCalled();
  });

  it('null when canceled', async () => {
    mockCanceled = true;
    expect(await pickFile({ maxBytes: 3 })).toBeNull();
  });

  it('refuses one that’s too large without reading it', async () => {
    mockFile.size = 50_000_001;
    await expect(pickFile({ maxBytes: 50_000_000 })).rejects.toThrow(
      new FileError('This file is too large. The limit is 50 MB.'),
    );
    expect(mockFile.bytes).not.toHaveBeenCalled();
    expect(mockFile.delete).toHaveBeenCalledTimes(1);
  });

  it('refuses one whose size wasn’t known until it was read', async () => {
    mockFile.size = null;
    await expect(pickFile({ maxBytes: 2 })).rejects.toThrow(FileError);
  });

  it('says so when it can’t be read, without its name', async () => {
    mockFile.bytes.mockRejectedValue(new Error('no such file: /private/export.csv'));
    await expect(pickFile({ maxBytes: 3 })).rejects.toThrow(
      new FileError('The file couldn’t be read. Choose it again.'),
    );
    expect(mockFile.delete).toHaveBeenCalledTimes(1);
  });

  it('a copy that can’t be deleted doesn’t stop it', async () => {
    mockFile.delete.mockImplementation(() => {
      throw new Error('busy');
    });
    expect((await pickFile({ maxBytes: 3 }))?.name).toBe('export.csv');
  });
});

const all = { maxBytes: 1_000_000, only: () => true };
const DAMAGED = new FileError(
  'This file is damaged or incomplete. Export it again, then choose the new one.',
);
const TOO_LARGE = new FileError('This file is too large once it’s unpacked.');

/** Writes `size` as what every file in the zip's directory unpacks to. */
function claim(zip: Uint8Array, size: number): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  for (let i = 0; i + 4 <= out.length; i++) {
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, size, true);
  }
  return out;
}

/** A zip written as a stream: each file's size only comes after it. */
function streamed(files: Record<string, string>): Uint8Array {
  const parts: Uint8Array[] = [];
  const zip = new Zip((err, part) => {
    if (err) throw err;
    parts.push(part);
  });
  for (const [name, content] of Object.entries(files)) {
    const file = new ZipDeflate(name);
    zip.add(file);
    file.push(strToU8(content), true);
  }
  zip.end();
  return new Uint8Array(Buffer.concat(parts));
}

describe('unzipText', () => {
  it('gives the text of the parts asked for, by path', () => {
    const zip = zipSync({
      'xl/workbook.xml': strToU8('<a>é</a>'),
      'xl/media/image1.png': new Uint8Array(5000),
      'stored.xml': [strToU8('plain'), { level: 0 }],
      'empty.xml': new Uint8Array(),
    });
    expect(unzipText(zip, { maxBytes: 100, only: (p) => p.endsWith('.xml') })).toEqual(
      new Map([
        ['xl/workbook.xml', '<a>é</a>'],
        ['stored.xml', 'plain'],
        ['empty.xml', ''],
      ]),
    );
  });

  it('reads one written as a stream, and parts longer than a step', () => {
    const long = Array.from({ length: 60_000 }, (_, i) => `row ${(i * 7919) % 10_007}`).join('\n');
    expect(unzipText(streamed({ 'a.csv': long, 'empty.csv': '', 'b.csv': 'b' }), all)).toEqual(
      new Map([
        ['a.csv', long],
        ['empty.csv', ''],
        ['b.csv', 'b'],
      ]),
    );
  });

  it('text that isn’t UTF-8 doesn’t stop it', () => {
    expect(unzipText(zipSync({ 'a.csv': new Uint8Array([0x61, 0xe9, 0x62]) }), all).get('a.csv')).toBe('a�b');
  });

  it('refuses more than the limit in all by the sizes in its directory', () => {
    const zip = zipSync({ 'a.xml': new Uint8Array(600), 'b.xml': new Uint8Array(600) });
    expect(() => unzipText(zip, { maxBytes: 1000, only: () => true })).toThrow(TOO_LARGE);
    expect(unzipText(zip, { maxBytes: 1000, only: (p) => p === 'a.xml' }).size).toBe(1);
    // Believed before anything is unpacked: a.xml is small enough, but says it isn't.
    expect(() => unzipText(claim(zip, 5000), { maxBytes: 1000, only: (p) => p === 'a.xml' })).toThrow(
      TOO_LARGE,
    );
  });

  it('stops at the limit when its directory lies', () => {
    const zip = claim(zipSync({ 'a.xml': new Uint8Array(50_000_000) }), 10);
    expect(() => unzipText(zip, all)).toThrow(TOO_LARGE);
  });

  it('one that’s cut short, or isn’t a zip, is damaged', () => {
    const zip = zipSync({ 'a.xml': strToU8('some text '.repeat(100)), 'b.xml': strToU8('b') });
    for (const bytes of [
      zip.subarray(0, zip.length - 30),
      zip.subarray(0, 40),
      new Uint8Array(),
      strToU8('no'),
    ]) {
      expect(() => unzipText(bytes, all)).toThrow(DAMAGED);
    }
    const garbled = zip.slice();
    garbled.fill(0xff, 36, 60);
    expect(() => unzipText(garbled, all)).toThrow(DAMAGED);
  });
});
