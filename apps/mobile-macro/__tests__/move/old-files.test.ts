import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Directory } from 'expo-file-system';
import { deleteOldCopies, pickOldFolder, readOldCopy } from '../../src/move/old-files';
import { oldApp } from '../../test/old-app';
import * as files from '../../test/phone-files';

/* Which files are copied, that the picked folder never changes, and that no copy is left. */

jest.mock('expo-file-system', () => jest.requireActual<typeof files>('../../test/phone-files').fileSystem);
jest.mock('expo-sqlite', () => jest.requireActual<typeof files>('../../test/phone-files').sqlite);

const { phone, contents, folderOf, leftovers, oldFolder } = files;

beforeEach(() => {
  phone.picks = null;
  phone.freeSpace = 10e9;
  phone.onCopy = () => undefined;
  phone.opened.length = 0;
});

const pick = async (dir: string): Promise<Directory> => {
  phone.picks = dir;
  return (await pickOldFolder())!;
};
const nothing = () => 'read';
const problem = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e: { title?: string; message: string }) => e.title ?? e.message,
  );

it('copies the database with what lies beside it, opens only the copy, and deletes it', async () => {
  const dir = folderOf(await oldApp(), {
    'macro_tracker.sqlite-wal': 'wal',
    'macro_tracker.sqlite-journal': 'journal',
    'macro_tracker.sqlite-shm': 'shm',
    'other.txt': 'x',
  });
  const before = contents(dir);
  await expect(readOldCopy(await pick(dir), () => leftovers().length)).resolves.toBe(3);
  expect(phone.opened).toHaveLength(1);
  expect(phone.opened[0]!.path.startsWith(phone.cache)).toBe(true);
  expect(phone.opened[0]!.beside).toEqual([
    'macro_tracker.sqlite',
    'macro_tracker.sqlite-journal',
    'macro_tracker.sqlite-wal',
  ]);
  expect(contents(dir)).toEqual(before);
  expect(leftovers()).toEqual([]);
});

it('deletes the copy when reading it fails, or copying is cut short', async () => {
  const dir = folderOf(await oldApp(), { 'macro_tracker.sqlite-wal': 'wal' });
  const folder = await pick(dir);
  await expect(
    readOldCopy(folder, () => {
      throw new Error('broken');
    }),
  ).rejects.toThrow('broken');
  expect(leftovers()).toEqual([]);
  phone.onCopy = (name) => {
    if (name.endsWith('-wal')) throw new Error('no space left');
  };
  expect(await problem(readOldCopy(folder, nothing))).toBe('The Old App’s Data Couldn’t Be Copied');
  expect(leftovers()).toEqual([]);
});

it('deletes at the next start what a killed app left, and never mixes it with a new copy', async () => {
  const left = join(phone.cache, 'move-from-old-app', 'earlier');
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, 'macro_tracker.sqlite-wal'), 'old');
  deleteOldCopies();
  expect(leftovers()).toEqual([]);
  expect(() => deleteOldCopies()).not.toThrow(); // nothing there

  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, 'macro_tracker.sqlite-wal'), 'old');
  await readOldCopy(await pick(folderOf(await oldApp())), nothing);
  expect(phone.opened[0]!.beside).toEqual(['macro_tracker.sqlite']);
});

it('says what’s wrong: another folder, no access, too little space, or the old app still open', async () => {
  const other = await pick(oldFolder({ 'notes.txt': 'x' }));
  expect(await problem(readOldCopy(other, nothing))).toBe('This Isn’t the Old App’s Folder');

  const dir = folderOf(await oldApp());
  const folder = await pick(dir);
  phone.freeSpace = 1e6;
  expect(await problem(readOldCopy(folder, nothing))).toBe('Not Enough Space');
  phone.freeSpace = null; // unknown: try
  expect(await problem(readOldCopy(folder, nothing))).toBe('none');

  phone.onCopy = () => writeFileSync(join(dir, 'macro_tracker.sqlite-journal'), 'writing');
  expect(await problem(readOldCopy(folder, nothing))).toBe('The Old App Is Still Open');
  phone.onCopy = () => undefined;

  rmSync(dir, { recursive: true });
  expect(await problem(readOldCopy(folder, nothing))).toBe('The Folder Couldn’t Be Read');
  expect(leftovers()).toEqual([]);
});

it('Cancel is no folder; any other failure of the picker is a problem', async () => {
  await expect(pickOldFolder()).resolves.toBeNull();
  phone.picks = new Error('No view controller');
  expect(await problem(pickOldFolder())).toBe('The Folder Couldn’t Be Read');
});
