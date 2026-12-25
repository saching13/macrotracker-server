import { orphanFiles } from '@macrotracker/mobile-photos/core';
import {
  compareChoices,
  defaultPair,
  deletePlan,
  editWrites,
  frameSize,
  nudge,
  ordered,
  posePairs,
  photoDays,
  photoNames,
  photoRow,
  resizeTarget,
  splitAt,
  startPair,
} from '@macrotracker/mobile-photos/core';
import type { ProgressPhotoRow } from '../../src/workout/types';

const H = (c: string) => c.repeat(64);
const SHA: Record<string, string> = { a1: H('1'), a2: H('2'), a3: H('3'), b1: H('4'), c1: H('5') };
const photo = (
  id: string,
  date: string,
  pose: ProgressPhotoRow['pose'],
  sha = SHA[id]!,
): ProgressPhotoRow => ({
  id,
  date,
  pose,
  blob_sha256: sha,
  width: 1536,
  height: 2048,
  content_type: 'image/jpeg',
  note: null,
});

const rows = [
  photo('a1', '2026-10-01', 'front'),
  photo('b1', '2026-10-01', 'back'),
  photo('a2', '2026-11-01', 'front'),
  photo('c1', '2026-11-01', 'side'),
  photo('a3', '2026-12-01', 'front'),
];

describe('resizeTarget', () => {
  it('shrinks the long edge to 2048 and leaves small images their size', () => {
    expect(resizeTarget(4032, 3024)).toEqual({ width: 2048 });
    expect(resizeTarget(3024, 4032)).toEqual({ height: 2048 });
    expect(resizeTarget(4000, 4000)).toEqual({ width: 2048 });
    expect(resizeTarget(2048, 1536)).toBeNull();
    expect(resizeTarget(800, 600)).toBeNull();
  });
});

describe('the grid', () => {
  it('groups by date, newest first, poses in order', () => {
    const days = photoDays(rows);
    expect(days.map((d) => d.date)).toEqual(['2026-12-01', '2026-11-01', '2026-10-01']);
    expect(days[1]!.photos.map((p) => p.pose)).toEqual(['front', 'side']);
    expect(days[2]!.photos.map((p) => p.pose)).toEqual(['front', 'back']);
  });

  it('filters by pose', () => {
    const days = photoDays(rows, 'front');
    expect(days.flatMap((d) => d.photos.map((p) => p.id))).toEqual(['a3', 'a2', 'a1']);
    expect(photoDays(rows, 'other')).toEqual([]);
  });
});

describe('before and after', () => {
  it('pairs a photo with the oldest of its pose, or the oldest with the newest', () => {
    expect(defaultPair(rows, 'a2')).toMatchObject({ before: { id: 'a1' }, after: { id: 'a2' } });
    expect(defaultPair(rows, 'a1')).toMatchObject({ before: { id: 'a1' }, after: { id: 'a3' } });
    expect(defaultPair(rows, 'c1')).toBeNull(); // the only side photo
    expect(defaultPair(rows, 'nope')).toBeNull();
  });

  it('offers the same pose first, newest first', () => {
    expect(compareChoices(rows, 'front').map((r) => r.id)).toEqual(['a3', 'a2', 'a1', 'c1', 'b1']);
  });

  it('orders any two photos by date', () => {
    expect(ordered(rows[4]!, rows[0]!)).toMatchObject({ before: { id: 'a1' }, after: { id: 'a3' } });
    expect(ordered(rows[0]!, rows[4]!)).toMatchObject({ before: { id: 'a1' }, after: { id: 'a3' } });
  });
});

describe('the pair to start with', () => {
  it('is the oldest and newest of each pose that has two', () => {
    expect(posePairs(rows)).toMatchObject([{ pose: 'front', before: { id: 'a1' }, after: { id: 'a3' } }]);
    expect(posePairs([...rows, photo('c2', '2026-09-01', 'side', H('6'))]).map((x) => x.pose)).toEqual([
      'front',
      'side',
    ]);
    expect(posePairs([])).toEqual([]);
  });

  it('is the two asked for, even when one is gone', () => {
    expect(startPair(rows, 'a2', 'c1')).toEqual({ before: 'a2', after: 'c1' });
    expect(startPair(rows, 'gone', 'a3')).toEqual({ before: 'gone', after: 'a3' });
  });

  it('is the first pose’s without two different ones, or with neither left', () => {
    expect(startPair(rows)).toEqual({ before: 'a1', after: 'a3' });
    expect(startPair(rows, 'gone', 'gone too')).toEqual({ before: 'a1', after: 'a3' });
    expect(startPair(rows, 'a2')).toEqual({ before: 'a1', after: 'a2' });
    expect(startPair(rows, undefined, 'a1')).toEqual({ before: 'a1', after: 'a3' });
    expect(startPair(rows, 'a2', 'a2')).toEqual({ before: 'a1', after: 'a2' });
    expect(startPair(rows, 'c1')).toEqual({ before: 'a1', after: 'a3' }); // the only side photo
    expect(startPair(rows.slice(1, 2))).toBeNull();
  });

  it('keeps two of the same day in the order given', () => {
    const [x, y] = [photo('x', '2026-12-01', 'front', H('6')), photo('y', '2026-12-01', 'front', H('7'))];
    expect(ordered(x, y)).toEqual({ before: x, after: y });
    expect(ordered(y, x)).toEqual({ before: y, after: x });
  });
});

describe('names', () => {
  it('say the pose and date, with the year when it’s another, and number those alike', () => {
    const more = [
      ...rows,
      photo('a4', '2026-12-01', 'front', H('6')),
      photo('o', '2025-12-01', 'other', H('7')),
    ];
    const names = photoNames(more, '2026-12-05');
    expect(names.get('b1')).toBe('Back photo, Oct 1');
    expect(names.get('a3')).toBe('Front photo 1 of 2, Dec 1');
    expect(names.get('a4')).toBe('Front photo 2 of 2, Dec 1');
    expect(names.get('o')).toBe('Photo, Dec 1, 2025');
  });
});

describe('the slider’s math', () => {
  it('maps a touch to the divider, clamped to the frame', () => {
    expect(splitAt(150, 300)).toBe(0.5);
    expect(splitAt(-20, 300)).toBe(0);
    expect(splitAt(400, 300)).toBe(1);
    expect(splitAt(0, 300)).toBe(0);
    expect(splitAt(10, 0)).toBe(0.5); // not laid out yet
    expect(splitAt(Number.NaN, 300)).toBe(0.5);
  });

  it('nudges by steps without leaving 0…1 or drifting', () => {
    expect(nudge(0.5, 0.1)).toBe(0.6);
    expect(nudge(0.95, 0.1)).toBe(1);
    expect(nudge(0.05, -0.1)).toBe(0);
    let s = 0.5;
    for (let i = 0; i < 3; i++) s = nudge(s, 0.1);
    expect(s).toBe(0.8);
  });

  it('fits the frame to the width, or to the height when the photo is tall', () => {
    expect(frameSize({ width: 1536, height: 2048 }, 300, 1000)).toEqual({ width: 300, height: 400 });
    expect(frameSize({ width: 1536, height: 2048 }, 300, 200)).toEqual({ width: 150, height: 200 });
    expect(frameSize({ width: 2048, height: 1024 }, 300, 1000)).toEqual({ width: 300, height: 150 });
    expect(frameSize({ width: 0, height: 0 }, 300, 1000)).toEqual({ width: 0, height: 0 });
  });
});

describe('rows', () => {
  const image = { sha256: H('f'), width: 1536, height: 2048, content_type: 'image/jpeg' as const };

  it('builds a valid row, a blank note as null', () => {
    expect(photoRow('p1', { date: '2026-12-01', pose: 'side', note: '  ' }, image)).toEqual({
      id: 'p1',
      date: '2026-12-01',
      pose: 'side',
      blob_sha256: H('f'),
      width: 1536,
      height: 2048,
      content_type: 'image/jpeg',
      note: null,
    });
    expect(photoRow('p1', { date: '2026-12-01', pose: 'side', note: ' after a cut ' }, image).note).toBe(
      'after a cut',
    );
  });

  it('refuses a bad date or a long note', () => {
    expect(() => photoRow('p1', { date: '12/01/2026', pose: 'front', note: '' }, image)).toThrow(
      'Enter a date as YYYY-MM-DD',
    );
    expect(() => photoRow('p1', { date: '2026-02-30', pose: 'front', note: '' }, image)).toThrow();
    expect(() =>
      photoRow('p1', { date: '2026-12-01', pose: 'front', note: 'x'.repeat(1001) }, image),
    ).toThrow('too long');
  });

  it('editing keeps the image', () => {
    const [w] = editWrites(rows[0]!, { date: '2026-10-02', pose: 'side', note: 'pump' });
    expect(w).toEqual({
      table: 'fit_progress_photos',
      op: 'upsert',
      row: { ...rows[0], date: '2026-10-02', pose: 'side', note: 'pump' },
    });
  });
});

describe('deleting', () => {
  it('tombstones the row and frees its image', () => {
    expect(deletePlan(rows, 'a2')).toEqual({
      writes: [{ table: 'fit_progress_photos', op: 'delete', id: 'a2' }],
      orphaned: H('2'),
    });
  });

  it('keeps an image another row still names', () => {
    const shared = [...rows, photo('dup', '2026-12-02', 'other', H('2'))];
    expect(deletePlan(shared, 'a2').orphaned).toBeNull();
    expect(deletePlan(rows, 'missing')).toEqual({ writes: [], orphaned: null });
  });

  it('finds files no row names and no upload waits for', () => {
    const left = rows.filter((r) => r.id !== 'b1' && r.id !== 'c1');
    expect(orphanFiles([H('1'), H('4'), H('5'), H('9')], left, new Set([H('9')]))).toEqual([H('4'), H('5')]);
  });
});
