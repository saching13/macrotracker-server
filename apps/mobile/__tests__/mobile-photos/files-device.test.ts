import { deviceFiles } from '@macrotracker/mobile-photos/files.device';

/* Images half written when the app was killed: nothing else would ever remove them. */

const mockNames = new Set<string>();
jest.mock('expo-file-system', () => {
  const nameOf = (parts: unknown[]) => String(parts.at(-1));
  class File {
    name: string;
    constructor(...parts: unknown[]) {
      this.name = nameOf(parts);
    }
    get exists() {
      return mockNames.has(this.name);
    }
    delete() {
      mockNames.delete(this.name);
    }
  }
  class Directory {
    exists = true;
    list() {
      return [...mockNames].map((n) => new File(n));
    }
  }
  return { File, Directory, Paths: { document: '/doc' } };
});

it('are removed, and whole images stay', () => {
  const sha = 'a'.repeat(64);
  mockNames
    .add(sha)
    .add(`${'b'.repeat(64)}.part`)
    .add('else.txt');
  deviceFiles.sweep?.();
  expect([...mockNames]).toEqual([sha, 'else.txt']);
});
