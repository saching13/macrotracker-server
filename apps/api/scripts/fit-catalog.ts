// Maps free-exercise-db (fixtures/fitness/free-exercise-db, public domain)
// onto our exercise catalog: Hevy's exercise types, equipment and muscle
// groups, plus aliases for search and import matching. Pure; used by
// gen-fit-catalog.ts and its unit test.
import {
  catalogExercise,
  MEDIA_SOURCE_LICENSES,
  mediaKindOf,
  sortMedia,
  type CatalogExercise,
  type Equipment,
  type ExerciseMedia,
  type ExerciseType,
  type MediaRole,
  type MuscleGroup,
} from '@macrotracker/shared';
import type { MediaManifest } from '../src/services/catalog-media.js';

/** One entry of free-exercise-db's `dist/exercises.json` (the fields we read). */
export interface SourceExercise {
  id: string;
  name: string;
  force: string | null;
  equipment: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string[];
  category: string;
  /** Pictures, relative to the repository's `exercises/`: `<id>/0.jpg` (start), `<id>/1.jpg` (end). */
  images?: string[];
}

const EQUIPMENT: Record<string, Equipment> = {
  barbell: 'barbell',
  'e-z curl bar': 'barbell',
  dumbbell: 'dumbbell',
  kettlebells: 'kettlebell',
  machine: 'machine',
  // Hevy files cable exercises under machine.
  cable: 'machine',
  bands: 'resistance_band',
  'body only': 'none',
  'medicine ball': 'other',
  'exercise ball': 'other',
  'foam roll': 'other',
  other: 'other',
};

const MUSCLES: Record<string, MuscleGroup> = {
  abdominals: 'abdominals',
  abductors: 'abductors',
  adductors: 'adductors',
  biceps: 'biceps',
  calves: 'calves',
  chest: 'chest',
  forearms: 'forearms',
  glutes: 'glutes',
  hamstrings: 'hamstrings',
  lats: 'lats',
  'lower back': 'lower_back',
  'middle back': 'upper_back',
  neck: 'neck',
  quadriceps: 'quadriceps',
  shoulders: 'shoulders',
  traps: 'traps',
  triceps: 'triceps',
};

const DISTANCE_CARDIO =
  /\b(run|running|jog|jogging|walk|walking|bicycl\w*|cycl\w*|bike|row\w*|skat\w*|elliptical|ski\w*|swim\w*|sprint\w*|stair\w*|step mill)\b/i;
const CARRY = /\b(walk|carry|drag|sled|yoke|push|prowler)\b/i;

function must<T>(map: Record<string, T>, key: string | null, what: string, id: string): T {
  const v = key == null ? undefined : map[key];
  if (v === undefined) throw new Error(`${id}: unmapped ${what} ${String(key)}`);
  return v;
}

export function exerciseType(src: SourceExercise): ExerciseType {
  const eq = src.equipment ?? 'body only';
  if (src.category === 'cardio') return DISTANCE_CARDIO.test(src.name) ? 'distance_duration' : 'duration';
  if (src.category === 'stretching' || eq === 'foam roll') return 'duration';
  if (src.category === 'strongman' && CARRY.test(src.name)) return 'short_distance_weight';
  if (/\bassisted\b/i.test(src.name)) return 'bodyweight_assisted_reps';
  if (/^weighted\b/i.test(src.name)) return 'weight_reps';
  if (src.force === 'static') {
    return eq === 'body only' || eq === 'exercise ball' ? 'duration' : 'weight_duration';
  }
  if (eq === 'body only') return 'bodyweight_reps';
  if (eq === 'bands' || eq === 'exercise ball') return 'reps_only';
  return 'weight_reps';
}

/**
 * Hevy titles for the most common lifts, so a Hevy import matches them
 * without review. Each must name a catalog id (the generator checks).
 */
export const HEVY_ALIASES: Record<string, string[]> = {
  'Barbell_Bench_Press_-_Medium_Grip': ['Bench Press (Barbell)'],
  'Barbell_Incline_Bench_Press_-_Medium_Grip': ['Incline Bench Press (Barbell)'],
  Decline_Barbell_Bench_Press: ['Decline Bench Press (Barbell)'],
  Dumbbell_Bench_Press: ['Bench Press (Dumbbell)'],
  Incline_Dumbbell_Press: ['Incline Bench Press (Dumbbell)'],
  'Close-Grip_Barbell_Bench_Press': ['Close Grip Bench Press'],
  Barbell_Squat: ['Squat (Barbell)'],
  Front_Barbell_Squat: ['Front Squat'],
  Barbell_Deadlift: ['Deadlift (Barbell)'],
  Romanian_Deadlift: ['Romanian Deadlift (Barbell)'],
  Standing_Military_Press: ['Overhead Press (Barbell)'],
  Dumbbell_Shoulder_Press: ['Shoulder Press (Dumbbell)'],
  Seated_Dumbbell_Press: ['Seated Overhead Press (Dumbbell)'],
  Arnold_Dumbbell_Press: ['Arnold Press (Dumbbell)'],
  Side_Lateral_Raise: ['Lateral Raise (Dumbbell)'],
  Front_Dumbbell_Raise: ['Front Raise (Dumbbell)'],
  Pullups: ['Pull Up'],
  Weighted_Pull_Ups: ['Pull Up (Weighted)'],
  'Chin-Up': ['Chin Up'],
  'Wide-Grip_Lat_Pulldown': ['Lat Pulldown (Cable)'],
  Seated_Cable_Rows: ['Seated Cable Row - V Grip (Cable)', 'Seated Row (Cable)'],
  Bent_Over_Barbell_Row: ['Bent Over Row (Barbell)'],
  'One-Arm_Dumbbell_Row': ['Dumbbell Row'],
  'T-Bar_Row_with_Handle': ['T Bar Row'],
  Barbell_Curl: ['Bicep Curl (Barbell)'],
  Dumbbell_Bicep_Curl: ['Bicep Curl (Dumbbell)'],
  Hammer_Curls: ['Hammer Curl (Dumbbell)'],
  'EZ-Bar_Curl': ['EZ Bar Biceps Curl'],
  Preacher_Curl: ['Preacher Curl (Barbell)'],
  'Triceps_Pushdown_-_Rope_Attachment': ['Triceps Rope Pushdown'],
  'EZ-Bar_Skullcrusher': ['Skullcrusher (Barbell)'],
  Cable_Rope_Overhead_Triceps_Extension: ['Overhead Triceps Extension (Cable)'],
  'Dips_-_Triceps_Version': ['Triceps Dip'],
  'Dips_-_Chest_Version': ['Chest Dip'],
  Pushups: ['Push Up'],
  Leg_Press: ['Leg Press (Machine)'],
  Leg_Extensions: ['Leg Extension (Machine)'],
  Lying_Leg_Curls: ['Lying Leg Curl (Machine)'],
  Seated_Leg_Curl: ['Seated Leg Curl (Machine)'],
  Barbell_Hip_Thrust: ['Hip Thrust (Barbell)'],
  Barbell_Lunge: ['Lunge (Barbell)'],
  Dumbbell_Lunges: ['Lunge (Dumbbell)'],
  Split_Squat_with_Dumbbells: ['Bulgarian Split Squat'],
  Standing_Calf_Raises: ['Standing Calf Raise'],
  Barbell_Shrug: ['Shrug (Barbell)'],
  Dumbbell_Shrug: ['Shrug (Dumbbell)'],
  Dumbbell_Flyes: ['Chest Fly (Dumbbell)'],
  Cable_Crossover: ['Cable Fly Crossovers'],
  Butterfly: ['Butterfly (Pec Deck)'],
  Crunches: ['Crunch'],
  Ab_Roller: ['Ab Wheel'],
  Hack_Squat: ['Hack Squat (Machine)'],
  Hyperextensions_Back_Extensions: ['Back Extension (Hyperextension)'],
  Good_Morning: ['Good Morning (Barbell)'],
  Upright_Barbell_Row: ['Upright Row (Barbell)'],
  Reverse_Flyes: ['Reverse Fly (Dumbbell)'],
  Running_Treadmill: ['Treadmill'],
  Rowing_Stationary: ['Rowing Machine'],
  Bicycling: ['Cycling'],
  Bicycling_Stationary: ['Stationary Bike'],
  Stairmaster: ['Stair Machine'],
  Rope_Jumping: ['Jump Rope'],
};

/** Lowercase letters and digits only: how titles and aliases are compared. */
export const matchKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const LEADING_EQUIPMENT: [RegExp, string][] = [
  [/^smith machine /i, 'Smith Machine'],
  [/^barbell /i, 'Barbell'],
  [/^dumbbell /i, 'Dumbbell'],
  [/^cable /i, 'Cable'],
  [/^kettlebell /i, 'Kettlebell'],
  [/^ez[- ]bar /i, 'EZ Bar'],
  [/^machine /i, 'Machine'],
  [/^band /i, 'Band'],
];

function singular(word: string): string {
  if (word.length <= 4 || !/s$/i.test(word) || /ss$/i.test(word)) return word;
  if (/(ch|sh|ss)es$/i.test(word)) return word.slice(0, -2);
  if (/yes$/i.test(word)) return word.slice(0, -2);
  return word.slice(0, -1);
}

/** Generated aliases: Hevy's "Name (Equipment)" form, the name without a " - variant" suffix, singular forms. */
export function candidateAliases(title: string): string[] {
  const out = new Set<string>();
  const bases = [title];
  const dash = title.indexOf(' - ');
  if (dash > 0) bases.push(title.slice(0, dash));
  const withBands = / - with bands$/i.test(title);
  for (const base of bases) {
    const words = base.split(' ');
    const sing = [...words.slice(0, -1), singular(words.at(-1)!)].join(' ');
    for (const name of new Set([base, sing])) {
      out.add(name);
      for (const [re, label] of LEADING_EQUIPMENT) {
        if (re.test(name)) out.add(`${name.replace(re, '')} (${label})`);
      }
      if (withBands && base !== title) out.add(`${name} (Band)`);
    }
  }
  out.delete(title);
  return [...out];
}

/** free-exercise-db's picture numbers: 0 is the start position, 1 the end. */
const IMAGE_ROLES: readonly MediaRole[] = ['start', 'end'];

/**
 * Each exercise's media from the manifest (media-manifest.json): its
 * `images`, in order, as start and end. Throws when the manifest lacks one
 * (regenerate it) or an exercise has more than two.
 */
export function catalogMedia(
  source: SourceExercise[],
  manifest: MediaManifest,
): Map<string, ExerciseMedia[]> {
  const files = new Map(manifest.files.map((f) => [f.path, f]));
  const license = MEDIA_SOURCE_LICENSES['free-exercise-db']!;
  const out = new Map<string, ExerciseMedia[]>();
  for (const x of source) {
    const images = x.images ?? [];
    if (images.length > IMAGE_ROLES.length) throw new Error(`${x.id}: more than two images`);
    const media = images.map((path, i): ExerciseMedia => {
      const f = files.get(path);
      if (!f) throw new Error(`${x.id}: ${path} isn't in media-manifest.json (regenerate it)`);
      return {
        kind: mediaKindOf(f.content_type),
        role: IMAGE_ROLES[i]!,
        sha256: f.sha256,
        content_type: f.content_type,
        width: f.width,
        height: f.height,
        bytes: f.bytes,
        source: 'free-exercise-db',
        license,
        attribution: null,
        path,
      };
    });
    if (media.length > 0) out.set(x.id, sortMedia(media));
  }
  return out;
}

/**
 * The whole catalog, sorted by id. An alias is kept only if it names one
 * exercise: one that matches another exercise's title, or that two exercises
 * would both claim, is dropped (the curated Hevy aliases win).
 */
export function buildCatalog(source: SourceExercise[], manifest?: MediaManifest): CatalogExercise[] {
  const media = manifest ? catalogMedia(source, manifest) : new Map<string, ExerciseMedia[]>();
  const byId = new Map(source.map((x) => [x.id, x]));
  for (const id of Object.keys(HEVY_ALIASES)) {
    if (!byId.has(id)) throw new Error(`HEVY_ALIASES names ${id}, which isn't in the catalog`);
  }
  const titleKeys = new Map(source.map((x) => [matchKey(x.name), x.id]));
  if (titleKeys.size !== source.length) throw new Error('two exercises have the same title');

  const curated = new Map<string, string>();
  for (const [id, names] of Object.entries(HEVY_ALIASES)) {
    for (const n of names) {
      const key = matchKey(n);
      const owner = titleKeys.get(key) ?? curated.get(key);
      if (owner && owner !== id) throw new Error(`Hevy alias ${n} for ${id} is already ${owner}`);
      curated.set(key, id);
    }
  }
  const claims = new Map<string, Set<string>>();
  const candidates = new Map<string, string[]>();
  for (const x of source) {
    const names = candidateAliases(x.name);
    candidates.set(x.id, names);
    for (const n of names) {
      const key = matchKey(n);
      if (!claims.has(key)) claims.set(key, new Set());
      claims.get(key)!.add(x.id);
    }
  }

  return [...source]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((x) => {
      const aliases: string[] = [];
      const keys = new Set([matchKey(x.name)]);
      const add = (n: string) => {
        const key = matchKey(n);
        if (keys.has(key)) return;
        keys.add(key);
        aliases.push(n);
      };
      for (const n of HEVY_ALIASES[x.id] ?? []) add(n);
      for (const n of candidates.get(x.id)!) {
        const key = matchKey(n);
        const owner = curated.get(key);
        if (owner && owner !== x.id) continue;
        if (titleKeys.has(key) && titleKeys.get(key) !== x.id) continue;
        if (!owner && claims.get(key)!.size > 1) continue;
        add(n);
      }

      const muscles = (xs: string[]) => xs.map((m) => must(MUSCLES, m, 'muscle', x.id));
      const sourcePrimary = muscles(x.primaryMuscles);
      const sourceSecondary = muscles(x.secondaryMuscles);
      let primary: MuscleGroup;
      let secondary: MuscleGroup[];
      if (x.category === 'cardio') {
        primary = 'cardio';
        secondary = [...sourcePrimary, ...sourceSecondary];
      } else {
        if (sourcePrimary.length === 0) throw new Error(`${x.id}: no primary muscle`);
        primary = sourcePrimary[0]!;
        secondary = [...sourcePrimary.slice(1), ...sourceSecondary];
      }
      secondary = [...new Set(secondary)].filter((m) => m !== primary);

      return catalogExercise.parse({
        id: x.id,
        title: x.name,
        type: exerciseType(x),
        equipment: must(EQUIPMENT, x.equipment ?? 'body only', 'equipment', x.id),
        primary_muscle: primary,
        secondary_muscles: secondary,
        aliases,
        category: x.category,
        instructions: x.instructions,
        media: media.get(x.id) ?? [],
      });
    });
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (xs: string[]) => (xs.length === 0 ? `'{}'::text[]` : `ARRAY[${xs.map(lit).join(', ')}]::text[]`);

/** The seed migration: replaces the whole catalog. */
export function catalogSql(catalog: CatalogExercise[]): string {
  const parts = [
    '-- Generated by apps/api/scripts/gen-fit-catalog.ts from fixtures/fitness/free-exercise-db',
    '-- (free-exercise-db, public domain: The Unlicense). Do not edit; generate a new migration.',
    'DELETE FROM "app"."fit_catalog";',
  ];
  const cols =
    '"id", "title", "type", "equipment", "primary_muscle", "secondary_muscles", "aliases", "category", "instructions", "media"';
  for (let i = 0; i < catalog.length; i += 100) {
    const rows = catalog
      .slice(i, i + 100)
      .map(
        (x) =>
          `(${[
            lit(x.id),
            lit(x.title),
            lit(x.type),
            lit(x.equipment),
            lit(x.primary_muscle),
            arr(x.secondary_muscles),
            arr(x.aliases),
            lit(x.category),
            arr(x.instructions),
            `${lit(JSON.stringify(x.media))}::jsonb`,
          ].join(', ')})`,
      );
    parts.push(
      `--> statement-breakpoint\nINSERT INTO "app"."fit_catalog" (${cols}) VALUES\n${rows.join(',\n')};`,
    );
  }
  return parts.join('\n') + '\n';
}
