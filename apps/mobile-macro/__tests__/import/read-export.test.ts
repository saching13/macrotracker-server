import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { history } from '@macrotracker/shared';
import { strToU8, zipSync } from 'fflate';
import { FileError } from '../../src/files/pick';
import { readExport, WHICH_FILE } from '../../src/import/read-export';

/* Another app's export, from its bytes. The files are made up; the old app's reading of them is in history.json. */

const FIXTURES = join(__dirname, '../../../../fixtures/switch');
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));
interface Vector {
  name: string;
  files: Record<string, string>;
  result: Pick<history.History, 'source' | 'days' | 'weights'> | null;
  error: string | null;
}
const { reads } = JSON.parse(readFileSync(join(FIXTURES, 'history.json'), 'utf8')) as { reads: Vector[] };
const vector = (name: string) => reads.find((r) => r.name === name)!;
const zipOf = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));

const expectLike = (got: history.History, { result }: Vector) => {
  expect(got.source).toBe(result!.source);
  expect(got.days).toEqual(result!.days);
  expect(got.weights).toEqual(result!.weights.map(({ date, value }) => ({ date, value })));
};

it.each([
  ['macrofactor-kg.xlsx', 'kg'],
  ['macrofactor-lb.xlsx', 'lb'],
  ['myfitnesspal.zip', null],
  ['myfitnesspal-nutrition.csv', null],
])('reads %s as the old app does', (name, unit) => {
  const got = readExport({ name, bytes: fixture(name) });
  expectLike(got, vector(name));
  expect(got.unit).toBe(unit);
});

it.each([
  ['macrofactor-kg.xlsx', 'export.zip'],
  ['macrofactor-kg.xlsx', 'export'],
  ['myfitnesspal.zip', 'export.xlsx'],
  ['myfitnesspal-nutrition.csv', 'export.xlsx'],
  ['myfitnesspal-nutrition.csv', 'export.txt'],
])('goes by what’s in it: %s named %s', (name, renamed) => {
  expectLike(readExport({ name: renamed, bytes: fixture(name) }), vector(name));
});

it('text that isn’t UTF-8 doesn’t stop it', () => {
  const bytes = new Uint8Array([
    ...strToU8('Date,Meal,Calories,Note\n2026-02-01,Lunch,500,caf'),
    0xe9,
    ...strToU8('\n2026-02-02,Lunch,600,\n'),
  ]);
  for (const file of [
    { name: 'a.csv', bytes },
    { name: 'a.zip', bytes: zipSync({ 'a.csv': bytes }) },
  ]) {
    expect(readExport(file).days.map((d) => d.kcal)).toEqual([500, 600]);
  }
});

const failure = (name: string, bytes: Uint8Array) => {
  try {
    readExport({ name, bytes });
  } catch (e) {
    expect(e).toBeInstanceOf(FileError);
    return (e as Error).message;
  }
  throw new Error('it was read');
};

it.each(['no-sheets.xlsx', 'no-carbs.xlsx', 'other.csv'])(
  '%s: what’s wrong, and which file to export',
  (name) => {
    const { files, error } = vector(name);
    const bytes = name.endsWith('.csv') ? strToU8(files[name]!) : zipOf(files);
    expect(failure(name, bytes)).toBe(`${error} ${WHICH_FILE}`);
  },
);

it('a file that’s something else entirely says which to export', () => {
  const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
  for (const [name, bytes] of [
    ['photo.png', picture],
    ['empty.csv', new Uint8Array()],
    ['photos.zip', zipSync({ 'photo.png': picture })],
  ] as const) {
    expect(failure(name, bytes)).toMatch(/^This doesn’t look like a MyFitnessPal export/);
    expect(failure(name, bytes)).toContain(WHICH_FILE);
  }
  // Such as one with a password, which isn't a zip.
  expect(failure('locked.xlsx', picture)).toBe(`That file isn’t a valid .xlsx. ${WHICH_FILE}`);
});

it('one that’s cut short is damaged', () => {
  const bytes = fixture('macrofactor-kg.xlsx');
  expect(failure('macrofactor-kg.xlsx', bytes.subarray(0, bytes.length - 40))).toMatch(
    /damaged or incomplete/,
  );
});

it('refuses more than 100 MB of text, but not for what it doesn’t read', () => {
  const { files } = vector('macrofactor-kg.xlsx');
  const parts = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]));
  const large = new Uint8Array(100_000_001);
  expect(failure('a.xlsx', zipSync({ ...parts, 'xl/styles.xml': large }))).toMatch(/too large/);
  expectLike(
    readExport({ name: 'a.xlsx', bytes: zipSync({ ...parts, 'xl/media/image1.png': large }) }),
    vector('macrofactor-kg.xlsx'),
  );
});
