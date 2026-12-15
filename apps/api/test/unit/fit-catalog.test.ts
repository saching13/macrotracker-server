import { readdirSync, readFileSync } from 'node:fs';
import { catalogExercise, exerciseMedia } from '@macrotracker/shared';
import { mediaManifest } from '../../src/services/catalog-media.js';
import { describe, expect, it } from 'vitest';
import {
  buildCatalog,
  catalogMedia,
  candidateAliases,
  catalogSql,
  HEVY_ALIASES,
  matchKey,
  type SourceExercise,
} from '../../scripts/fit-catalog.js';

const source = JSON.parse(
  readFileSync(
    new URL('../../../../fixtures/fitness/free-exercise-db/exercises.json', import.meta.url),
    'utf8',
  ),
) as SourceExercise[];
const manifest = mediaManifest.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../../fixtures/fitness/free-exercise-db/media-manifest.json', import.meta.url),
      'utf8',
    ),
  ),
);
const catalog = buildCatalog(source, manifest);
const byId = new Map(catalog.map((x) => [x.id, x]));

describe('exercise catalog', () => {
  it('maps every free-exercise-db exercise onto our enums', () => {
    expect(catalog).toHaveLength(source.length);
    expect(byId.size).toBe(catalog.length);
    for (const x of catalog) {
      expect(() => catalogExercise.parse(x)).not.toThrow();
      expect(x.secondary_muscles).not.toContain(x.primary_muscle);
    }
  });

  it('picks sensible types, equipment and muscles', () => {
    expect(byId.get('Barbell_Bench_Press_-_Medium_Grip')).toMatchObject({
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'chest',
    });
    expect(byId.get('Pullups')).toMatchObject({
      type: 'bodyweight_reps',
      equipment: 'none',
      primary_muscle: 'lats',
    });
    expect(byId.get('Plank')).toMatchObject({ type: 'duration' });
    expect(byId.get('Running_Treadmill')).toMatchObject({
      type: 'distance_duration',
      primary_muscle: 'cardio',
    });
    for (const bike of ['Fan_Bike', 'Recumbent_Bike']) {
      expect(byId.get(bike), bike).toMatchObject({ type: 'distance_duration' });
    }
    expect(byId.get('Farmers_Walk')).toMatchObject({ type: 'short_distance_weight' });
    expect(byId.get('Band_Assisted_Pull-Up')).toMatchObject({ type: 'bodyweight_assisted_reps' });
    expect(byId.get('Cable_Crunch')).toMatchObject({ equipment: 'machine' });
    expect(byId.get('Seated_Cable_Rows')!.primary_muscle).toBe('upper_back');
  });

  it('gives each alias to one exercise only, never another’s title', () => {
    const titles = new Map(catalog.map((x) => [matchKey(x.title), x.id]));
    const owners = new Map<string, string>();
    for (const x of catalog) {
      for (const a of x.aliases) {
        const key = matchKey(a);
        expect(owners.get(key), a).toBeUndefined();
        owners.set(key, x.id);
        expect(titles.get(key) ?? x.id, a).toBe(x.id);
      }
    }
    // Every Hevy title finds its exercise (an alias, or the title itself once normalized).
    for (const [id, names] of Object.entries(HEVY_ALIASES)) {
      for (const n of names) expect(owners.get(matchKey(n)) ?? titles.get(matchKey(n)), n).toBe(id);
    }
  });

  it('generates Hevy-style and singular aliases', () => {
    expect(candidateAliases('Barbell Bench Press - Medium Grip')).toEqual(
      expect.arrayContaining([
        'Bench Press - Medium Grip (Barbell)',
        'Barbell Bench Press',
        'Bench Press (Barbell)',
      ]),
    );
    expect(candidateAliases('Hammer Curls')).toEqual(['Hammer Curl']);
    expect(candidateAliases('Dumbbell Flyes')).toEqual(
      expect.arrayContaining(['Fly (Dumbbell)', 'Dumbbell Fly']),
    );
    expect(candidateAliases('Plank')).toEqual([]);
  });

  it('writes SQL with quotes escaped', () => {
    const sql = catalogSql([
      {
        id: 'x',
        title: "Farmer's Walk",
        type: 'short_distance_weight',
        equipment: 'other',
        primary_muscle: 'forearms',
        secondary_muscles: [],
        aliases: ["Farmer's Carry"],
        category: 'strongman',
        instructions: ["Don't drop it."],
        media: [],
      },
    ]);
    expect(sql).toContain('DELETE FROM "app"."fit_catalog";');
    expect(sql).toContain("'Farmer''s Walk'");
    expect(sql).toContain("ARRAY['Farmer''s Carry']::text[]");
    expect(sql).toContain("'{}'::text[]");
    expect(sql).toContain("'[]'::jsonb");
  });

  it('lists each exercise’s pictures as start and end, from the manifest', () => {
    const sitUp = byId.get('3_4_Sit-Up')!;
    expect(sitUp.media.map((m) => [m.role, m.path])).toEqual([
      ['start', '3_4_Sit-Up/0.jpg'],
      ['end', '3_4_Sit-Up/1.jpg'],
    ]);
    const files = new Map(manifest.files.map((f) => [f.path, f]));
    let n = 0;
    for (const x of catalog) {
      const src = source.find((s) => s.id === x.id)!;
      expect(x.media).toHaveLength(src.images?.length ?? 0);
      for (const m of x.media) {
        n++;
        expect(() => exerciseMedia.parse(m)).not.toThrow();
        expect(m).toMatchObject({
          kind: 'image',
          content_type: 'image/jpeg',
          source: 'free-exercise-db',
          license: 'Unlicense',
          sha256: files.get(m.path)!.sha256,
          bytes: files.get(m.path)!.bytes,
        });
      }
    }
    expect(n).toBe(manifest.files.length);
    expect(manifest.total_bytes).toBe(manifest.files.reduce((t, f) => t + f.bytes, 0));
  });

  it('refuses a manifest that lacks a picture, and an exercise with more than two', () => {
    const one = source.find((x) => x.id === '3_4_Sit-Up')!;
    expect(() => catalogMedia([one], { ...manifest, files: [] })).toThrow(/isn't in media-manifest/);
    expect(() => catalogMedia([{ ...one, images: ['a/0.jpg', 'a/1.jpg', 'a/2.jpg'] }], manifest)).toThrow(
      /more than two/,
    );
    expect(buildCatalog(source).every((x) => x.media.length === 0)).toBe(true);
  });

  it('matches the latest committed seed migration', () => {
    const dir = new URL('../../drizzle/', import.meta.url);
    // The latest generated one (a schema migration may share the name).
    const latest = readdirSync(dir)
      .filter((f) => /^\d+_fit_catalog.*\.sql$/.test(f))
      .filter((f) => readFileSync(new URL(f, dir), 'utf8').startsWith('-- Generated by'))
      .sort()
      .at(-1)!;
    expect(readFileSync(new URL(latest, dir), 'utf8')).toBe(catalogSql(catalog));
  });
});
