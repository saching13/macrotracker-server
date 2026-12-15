import { createHash, randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

/**
 * F6: the fitness pages. Log a workout after the fact and see its records in
 * the feed, build a routine and a schedule, import a Hevy CSV through the
 * preview → mappings → commit flow, and switch the units to pounds. Each
 * project (desktop, phone) uses its own exercise, so their records don't mix.
 */
const email = process.env.E2E_EMAIL ?? 'e2e@example.test';
const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// One sign-in for the file (sign-in is rate limited): the tests share a page, in order.
test.describe.configure({ mode: 'serial' });
let page: Page;
let auth: Record<string, string>;

test.beforeAll(async ({ browser }, info) => {
  const { baseURL, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = info.project.use;
  page = await browser.newPage({ baseURL, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  // A bearer token for arranging data through the API, from the browser's own refresh cookie.
  const token = await page.evaluate(async () => {
    const csrf = decodeURIComponent(/(?:^|;\s*)mt_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '');
    const res = await fetch('/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'x-csrf-token': csrf },
    });
    return ((await res.json()) as { access_token: string }).access_token;
  });
  auth = { authorization: `Bearer ${token}` };
});

test.afterAll(async () => {
  await page.close();
});

/** A deep link: the server serves the fitness pages, and the session survives the load. */
async function open(path: string) {
  // Not mid-refresh: a reload that cuts off a token refresh loses the rotated cookie.
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

const fitnessTab = (name: string) =>
  page.getByRole('navigation', { name: 'Fitness' }).getByRole('link', { name, exact: true }).click();

test('the Fitness tab opens the fitness home', async () => {
  await open('/');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Fitness' }).click();
  await expect(page.getByRole('heading', { name: 'Fitness', exact: true })).toBeVisible();
  await expect(page.getByTestId('profile-header')).toContainText('Workouts');
});

test('logs a past workout and sees its records in the feed', async ({ request }, info) => {
  // Unique per attempt: a retry would otherwise find two exercises by this name.
  const name = `E2E Press ${info.project.name} ${randomUUID().slice(0, 8)}`;
  // A custom exercise and an earlier session to beat (a first session sets no records).
  const exerciseId = randomUUID();
  const ex = await request.post('/fitness/v1/exercises', {
    headers: auth,
    data: { id: exerciseId, title: name, type: 'weight_reps', equipment: 'barbell', primary_muscle: 'chest' },
  });
  expect(ex.ok(), await ex.text()).toBe(true);
  const start = new Date(`${daysAgo(4)}T18:00:00`);
  const base = await request.post('/fitness/v1/workouts', {
    headers: auth,
    data: {
      id: randomUUID(),
      title: `E2E baseline ${info.project.name}`,
      local_date: daysAgo(4),
      started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3_600_000).toISOString(),
      exercises: [{ exercise_id: exerciseId, sets: [{ type: 'normal', weight_kg: 60, reps: 5 }] }],
    },
  });
  expect(base.ok(), await base.text()).toBe(true);

  await open('/fitness/workouts');
  await page.getByRole('link', { name: 'Add past workout' }).click();
  await expect(page.getByRole('heading', { name: 'Add past workout' })).toBeVisible();
  const title = `E2E backfill ${name.slice(10)}`;
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Date').fill(daysAgo(2));
  await page.getByRole('button', { name: 'Add exercise' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add exercise' });
  await sheet.getByPlaceholder('Search exercises').fill(name);
  await sheet.getByTestId('exercise-option').filter({ hasText: name }).click();
  await page.getByLabel('Set 1 weight (kg)').fill('70');
  await page.getByLabel('Set 1 reps').fill('5');
  await page.getByRole('button', { name: '+ Add set' }).click();
  await page.getByLabel('Set 2 reps').fill('6');
  await page.getByRole('button', { name: 'Save workout' }).click();

  // The detail shows the records it set.
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByTestId('workout-pr').first()).toBeVisible();
  await expect(page.getByTestId('set-row')).toHaveCount(2);
  await expect(page.getByTestId('set-row').first()).toContainText('70 kg × 5');

  // The feed: grouped by week, with the PR count.
  await page.getByRole('link', { name: '‹ Workouts' }).click();
  const card = page.getByTestId('workout-card').filter({ hasText: title });
  await expect(card).toBeVisible();
  await expect(card).toContainText('PR');

  // Edit it: one more rep on set 2.
  await card.click();
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Set 2 reps').fill('7');
  await page.getByRole('button', { name: 'Save workout' }).click();
  await expect(page.getByTestId('set-row').nth(1)).toContainText('× 7');

  // The exercise's page has the record and the history.
  await page.getByRole('link', { name }).first().click();
  await expect(page.getByTestId('record').first()).toBeVisible();
  await expect(page.getByTestId('history-session')).toHaveCount(2);
});

test('creates a routine and puts it on the schedule', async () => {
  const info = test.info();
  await open('/fitness/routines');
  const name = `E2E Push ${info.project.name}`;
  await page.getByRole('link', { name: 'New routine' }).click();
  await page.getByLabel('Routine name').fill(name);
  await page.getByRole('button', { name: 'Add exercise' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add exercise' });
  await sheet.getByPlaceholder('Search exercises').fill('bench press barbell');
  await sheet.getByTestId('exercise-option').first().click();
  await expect(page.getByTestId('routine-exercise')).toHaveCount(1);
  await page.getByLabel('Set 1 reps from').fill('6');
  await page.getByLabel('Set 1 reps to').fill('10');
  await page.getByRole('button', { name: 'Save routine' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible();
  const routine = page.getByTestId('routine').filter({ hasText: name });
  await expect(routine).toContainText('1 exercises · 3 sets');

  // Every weekday on this routine: the next session is it.
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
    await page.getByLabel(day, { exact: true }).selectOption({ label: name });
  }
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await expect(page.getByText(`Next: ${name}`)).toBeVisible();
  await fitnessTab('Home');
  await expect(page.getByTestId('next-session')).toHaveText(name);

  // Reopen it: the rep range stuck.
  await fitnessTab('Routines');
  await page.getByTestId('routine').filter({ hasText: name }).click();
  await expect(page.getByLabel('Set 1 reps to')).toHaveValue('10');
});

test('imports a Hevy CSV through preview and commit', async () => {
  await open('/fitness/import');
  await page.getByLabel('From').selectOption('hevy-csv');
  await page.getByLabel('CSV file').setInputFiles('../../fixtures/fitness/import/hevy.csv');
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByTestId('import-status')).toContainText('Ready to review');
  await expect(page.getByTestId('import-counts')).toContainText('2 workouts');
  // The unreadable row is a warning, not a failure.
  await expect(page.getByText(/Warnings \(\d+\)/)).toBeVisible();

  // Map one exercise by hand.
  await page.getByTestId('import-exercise').filter({ hasText: 'Landmine Twist' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep as a new custom exercise' }).click();
  await expect(page.getByTestId('import-exercise').filter({ hasText: 'Landmine Twist' })).toContainText(
    'your mapping',
  );

  await page.getByRole('button', { name: 'Commit import' }).click();
  await expect(page.getByTestId('import-status')).toContainText('Imported', { timeout: 20_000 });
  await expect(page.getByTestId('import-result')).toContainText('Wrote 2 workouts');
  await page.getByRole('link', { name: 'See your workouts' }).click();
  await expect(page.getByTestId('workout-card').filter({ hasText: 'Push Day' })).toBeVisible();
});

test('switching to pounds shows lb everywhere', async () => {
  await open('/fitness/settings');
  await page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'lb' }).click();
  await expect(
    page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'lb' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Weight rounding step')).toHaveValue('5');
  await fitnessTab('Workouts');
  await expect(page.getByTestId('workout-card').first()).toContainText(' lb');
  await page.getByTestId('workout-card').first().click();
  await expect(page.getByTestId('set-row').first()).toContainText('lb');

  // Back to kilograms for the other tests.
  await page.getByRole('link', { name: '‹ Workouts' }).click();
  await fitnessTab('Settings');
  await page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'kg' }).click();
  await expect(page.getByLabel('Weight rounding step')).toHaveValue('2.5');
});

test('adds a body measurement', async () => {
  await open('/fitness/measures');
  await page.getByRole('button', { name: 'Add measurement' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add measurement' });
  await sheet.getByLabel('Date').fill(daysAgo(1));
  await sheet.getByLabel('Waist (cm)').fill('81.5');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('measurement').first()).toContainText('Waist 81.5 cm');
});

// ── Editing keeps what the forms don't show (review of F6) ──

/** Arranges and checks data through the API as the signed-in user. */
async function call<T = unknown>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
) {
  const res = await page.request.fetch(path, {
    method,
    headers: auth,
    ...(data !== undefined ? { data } : {}),
  });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (res.status() === 204 ? null : await res.json()) as T;
}
const setUnits = (u: Record<string, string>) => call('PATCH', '/fitness/v1/settings', u);
const metricUnits = { unit_weight: 'kg', unit_distance: 'km', unit_length: 'cm' };

interface WireSet {
  id: string;
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
  rpe: number | null;
  rir: number | null;
  custom_metric: number | null;
  completed_at: string | null;
  target_weight_kg: number | null;
  target_reps: number | null;
  target_reason: string | null;
  rir_target?: number | null;
}
interface WireWorkout {
  id: string;
  started_at: string;
  ended_at: string | null;
  schedule_slot: string | null;
  exercises: {
    exercise_id: string;
    exercise_title: string;
    substituted_for: string | null;
    superset_group: number | null;
    sets: WireSet[];
  }[];
}

async function newExercise(title: string, type: string) {
  const id = randomUUID();
  await call('POST', '/fitness/v1/exercises', {
    id,
    title,
    type,
    equipment: type === 'distance_duration' ? 'none' : 'barbell',
    primary_muscle: type === 'distance_duration' ? 'cardio' : 'chest',
  });
  return id;
}

test('editing a workout in pounds keeps its targets, times and exact weights', async () => {
  const p = test.info().project.name;
  await setUnits({ unit_weight: 'lb' });
  try {
    const exerciseId = await newExercise(`E2E Row ${p}`, 'weight_reps');
    const plannedId = await newExercise(`E2E Planned row ${p}`, 'weight_reps');
    const baseStart = new Date(`${daysAgo(9)}T18:00:00`);
    await call('POST', '/fitness/v1/workouts', {
      id: randomUUID(),
      title: `E2E row baseline ${p}`,
      local_date: daysAgo(9),
      started_at: baseStart.toISOString(),
      ended_at: new Date(baseStart.getTime() + 3_600_000).toISOString(),
      exercises: [{ exercise_id: exerciseId, sets: [{ type: 'normal', weight_kg: 20, reps: 5 }] }],
    });
    // Seconds and milliseconds the start field can't show; a length that isn't whole minutes.
    const started = new Date(new Date(`${daysAgo(8)}T07:05:00`).getTime() + 13_500);
    const ended = new Date(started.getTime() + 2_850_250);
    const completed = new Date(started.getTime() + 600_000).toISOString();
    const workoutId = randomUUID();
    const title = `E2E row session ${p}`;
    await call('POST', '/fitness/v1/workouts', {
      id: workoutId,
      title,
      local_date: daysAgo(8),
      started_at: started.toISOString(),
      ended_at: ended.toISOString(),
      exercises: [
        {
          exercise_id: exerciseId,
          exercise_title: 'Row (as logged)',
          substituted_for: plannedId,
          superset_group: 0,
          sets: [
            {
              type: 'normal',
              weight_kg: 80,
              reps: 5,
              rpe: 8,
              rir: 2,
              custom_metric: 1.5,
              completed_at: completed,
              target_weight_kg: 80,
              target_reps: 5,
              target_reason: 'Hit 5 last time',
            },
            { type: 'normal', weight_kg: 81.3, reps: 5 },
          ],
        },
        // The same exercise again: one session-volume badge, not two.
        { exercise_id: exerciseId, superset_group: 0, sets: [{ type: 'normal', weight_kg: 50, reps: 10 }] },
      ],
    });
    const before = await call<WireWorkout>('GET', `/fitness/v1/workouts/${workoutId}`);

    await open(`/fitness/workouts/${workoutId}/edit`);
    const first = page.getByTestId('editor-exercise').nth(0);
    const second = page.getByTestId('editor-exercise').nth(1);
    await expect(first.getByLabel('Set 1 weight (lb)')).toHaveValue('176.37');
    await expect(first.getByLabel('Set 1 RIR')).toHaveValue('2');
    await first.getByLabel('Set 1 reps').fill('6');
    await first.getByLabel('Set 2 RIR').selectOption('1');
    // Unlinking a two-exercise superset leaves no superset behind.
    await second.getByRole('button', { name: 'Unlink' }).click();
    await expect(page.getByText('Superset 1')).toHaveCount(0);
    await page.getByRole('button', { name: 'Save workout' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByTestId('workout-exercise')).toHaveCount(2);
    await expect(page.getByTestId('session-pr')).toHaveCount(1);

    const after = await call<WireWorkout>('GET', `/fitness/v1/workouts/${workoutId}`);
    expect(Date.parse(after.started_at)).toBe(Date.parse(before.started_at));
    expect(Date.parse(after.ended_at!)).toBe(Date.parse(before.ended_at!));
    const [a, b] = after.exercises;
    expect(a!.exercise_title).toBe('Row (as logged)');
    expect(a!.substituted_for).toBe(plannedId);
    expect([a!.superset_group, b!.superset_group]).toEqual([null, null]);
    expect(a!.sets[0]).toMatchObject({
      weight_kg: 80,
      reps: 6,
      rpe: 8,
      rir: 2,
      custom_metric: 1.5,
      target_weight_kg: 80,
      target_reps: 5,
      target_reason: 'Hit 5 last time',
    });
    expect(Date.parse(a!.sets[0]!.completed_at!)).toBe(Date.parse(completed));
    expect(a!.sets[1]).toMatchObject({ weight_kg: 81.3, reps: 5, rir: 1 });
    expect(b!.sets[0]).toMatchObject({ weight_kg: 50, reps: 10 });

    // Changing the start time does move it, read in the browser's zone.
    await open(`/fitness/workouts/${workoutId}/edit`);
    await page.getByLabel('Start').fill('09:30');
    await page.getByRole('button', { name: 'Save workout' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    const moved = await call<WireWorkout>('GET', `/fitness/v1/workouts/${workoutId}`);
    const expectStart = new Date(`${daysAgo(8)}T09:30:00`).getTime();
    expect(Date.parse(moved.started_at)).toBe(expectStart);
    expect(Date.parse(moved.ended_at!) - Date.parse(moved.started_at)).toBe(2_850_250);
  } finally {
    await setUnits(metricUnits);
  }
});

test('editing a routine keeps distances and RIR targets, and waits for exercise types', async () => {
  const p = test.info().project.name;
  await setUnits({ unit_weight: 'lb', unit_distance: 'km' });
  try {
    const runId = await newExercise(`E2E Run ${p}`, 'distance_duration');
    const rowId = await newExercise(`E2E Routine row ${p}`, 'weight_reps');
    const routineId = randomUUID();
    await call('POST', '/fitness/v1/routines', {
      id: routineId,
      title: `E2E Run day ${p}`,
      exercises: [
        { exercise_id: runId, sets: [{ type: 'normal', distance_m: 5000, duration_s: 1500.5 }] },
        {
          exercise_id: rowId,
          sets: [{ type: 'normal', reps_min: 5, reps_max: 8, weight_kg: 80, rir_target: 2 }],
        },
      ],
    });

    // Hold the run's lookup: Save waits until every exercise's type is known.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(`**/fitness/v1/exercises/${runId}`, async (route) => {
      await held;
      await route.continue();
    });
    await open(`/fitness/routines/${routineId}`);
    const save = page.getByRole('button', { name: 'Save routine' });
    await expect(save).toBeDisabled();
    release();
    await expect(save).toBeEnabled();
    await page.unroute(`**/fitness/v1/exercises/${runId}`);

    const run = page.getByTestId('routine-exercise').nth(0);
    await expect(run.getByLabel('Set 1 distance')).toHaveValue('5');
    await expect(page.getByTestId('routine-exercise').nth(1).getByLabel('Set 1 weight')).toHaveValue(
      '176.37',
    );
    await run.getByLabel('Set 1 distance').fill('6');
    await save.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible();

    const r = await call<{ exercises: { sets: WireSet[] }[] }>('GET', `/fitness/v1/routines/${routineId}`);
    expect(r.exercises[0]!.sets[0]).toMatchObject({ distance_m: 6000, duration_s: 1500.5 });
    expect(r.exercises[1]!.sets[0]).toMatchObject({ weight_kg: 80, reps_min: 5, reps_max: 8, rir_target: 2 });
  } finally {
    await setUnits(metricUnits);
  }
});

test('Log it fills the schedule slot and survives an exercise that fails to load', async () => {
  const date = daysAgo(0);
  const { next } = await call<{
    next: { routine_id: string; slot: number; date: string; routine_title: string } | null;
  }>('GET', `/fitness/v1/schedule/next?today=${date}`);
  expect(next).not.toBeNull();
  const routine = await call<{ exercises: { exercise_id: string }[] }>(
    'GET',
    `/fitness/v1/routines/${next!.routine_id}`,
  );
  const broken = routine.exercises[0]!.exercise_id;
  const pattern = `**/fitness/v1/exercises/${broken}`;
  await page.route(pattern, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'not_found', message: 'Not found', request_id: 'e2e' } }),
    }),
  );
  try {
    await open('/fitness');
    await page.getByRole('link', { name: 'Log it' }).click();
    await expect(page.getByRole('heading', { name: 'Add past workout' })).toBeVisible();
    await expect(page.getByText(/Couldn’t load/)).toBeVisible();
    if (next!.date > date) await page.getByLabel('Date').fill(date);
    await page.getByRole('button', { name: 'Save workout' }).click();
    await expect(page.getByRole('heading', { name: next!.routine_title })).toBeVisible();
  } finally {
    await page.unroute(pattern);
  }
  const id = /\/fitness\/workouts\/([^/?#]+)$/.exec(new URL(page.url()).pathname)![1]!;
  const w = await call<WireWorkout>('GET', `/fitness/v1/workouts/${id}`);
  expect(w.schedule_slot).toBe(String(next!.slot));
  // The server snapshotted the title the page couldn't read.
  expect(w.exercises[0]!.exercise_title).not.toBe(broken);
  // Out of the way of the later tests, which read the newest workout.
  await call('DELETE', `/fitness/v1/workouts/${id}`);
});

test('moving a measurement onto a taken date asks first and keeps exact values', async () => {
  const p = test.info().project.name;
  const from = daysAgo(p === 'desktop' ? 20 : 30);
  const to = daysAgo(p === 'desktop' ? 21 : 31);
  await setUnits({ unit_weight: 'lb', unit_length: 'in' });
  try {
    await call('PUT', `/fitness/v1/body-measurements/${from}`, { lean_mass_kg: 60.3, waist_cm: 80.3 });
    await call('PUT', `/fitness/v1/body-measurements/${to}`, { waist_cm: 95 });
    await open('/fitness/measures');
    const fromLabel = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${from}T00:00:00Z`));
    await page
      .getByTestId('measurement')
      .filter({ hasText: fromLabel })
      .filter({ hasText: 'Waist 31.6 in' })
      .click();
    const sheet = page.getByRole('dialog', { name: 'Edit measurement' });
    await expect(sheet.getByLabel('Lean body mass (lb)')).toHaveValue('132.94');
    await sheet.getByLabel('Date').fill(to);
    await expect(sheet.getByTestId('replace-warning')).toBeVisible();
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet.getByTestId('replace-warning')).toContainText('Replace it');
    await sheet.getByRole('button', { name: 'Replace' }).click();
    await expect(sheet).toBeHidden();

    const moved = await call<{ lean_mass_kg: number; waist_cm: number }>(
      'GET',
      `/fitness/v1/body-measurements/${to}`,
    );
    expect(moved).toMatchObject({ lean_mass_kg: 60.3, waist_cm: 80.3 });
    const old = await page.request.get(`/fitness/v1/body-measurements/${from}`, { headers: auth });
    expect(old.status()).toBe(404);
  } finally {
    await setUnits(metricUnits);
  }
});

test('a gym: plates on a workout done there, and editing it on the gyms page', async () => {
  const info = test.info();
  // Not the active gym, so the other tests' targets don't change: the workout names it instead.
  const gymId = randomUUID();
  const name = `E2E Gym ${info.project.name}`;
  await call('POST', '/fitness/v1/gyms', {
    id: gymId,
    name,
    unit: 'kg',
    bars: [{ name: 'Bar', weight: 20 }],
    plates: [
      { weight: 20, unit: 'kg', count: 4 },
      { weight: 5, unit: 'kg', count: 2 },
    ],
    active: false,
  });
  const workoutId = randomUUID();
  const start = new Date(`${daysAgo(3)}T07:00:00`);
  try {
    await call('POST', '/fitness/v1/workouts', {
      id: workoutId,
      title: `E2E plates ${info.project.name}`,
      local_date: daysAgo(3),
      started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3_600_000).toISOString(),
      gym_id: gymId,
      exercises: [
        {
          exercise_id: 'Barbell_Bench_Press_-_Medium_Grip',
          sets: [{ type: 'normal', weight_kg: 70, reps: 5 }],
        },
      ],
    });
    await open(`/fitness/workouts/${workoutId}`);
    await expect(page.getByTestId('set-plates')).toContainText('20 + 2×(20, 5) kg');

    await open('/fitness/gyms');
    await page.getByRole('link', { name: new RegExp(name) }).click();
    await expect(page.getByRole('heading', { name: 'Edit gym' })).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(`${name} renamed`);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Gyms' })).toBeVisible();
    await expect(page.getByText(`${name} renamed`)).toBeVisible();
  } finally {
    // Out of the way of the later tests (they read the newest workout). Through the shared
    // page's context, which outlives this test; a failed cleanup mustn't hide the real error.
    for (const path of [`/fitness/v1/workouts/${workoutId}`, `/fitness/v1/gyms/${gymId}`]) {
      await page.request.delete(path, { headers: auth }).catch(() => undefined);
    }
  }
});

test('exercise media: start/end videos alone, and credits for every file', async () => {
  const p = test.info().project.name;
  const id = await newExercise(`E2E Media ${p}`, 'weight_reps');
  // Per project: the page keeps media by hash for its lifetime.
  const hash = (c: string) => createHash('sha256').update(`${c} ${p}`).digest('hex');
  const entry = (sha256: string, role: string, extra: Record<string, unknown> = {}) => ({
    kind: 'image',
    role,
    sha256,
    content_type: 'image/png',
    width: 1,
    height: 1,
    bytes: 68,
    source: 'local',
    license: 'CC BY',
    attribution: null,
    path: `${id}/${role}.png`,
    ...extra,
  });
  let media: unknown[] = [];
  const exercise = `**/fitness/v1/exercises/${id}`;
  const files = '**/fitness/v1/catalog/media/*';
  await page.route(exercise, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), media } });
  });
  await page.route(files, (route) =>
    route.request().url().includes(hash('a'))
      ? route.fulfill({ contentType: 'video/mp4', body: Buffer.from('not really a video') })
      : route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
            'base64',
          ),
        }),
  );
  try {
    // Only a start video: a player (that doesn't start by itself), not a crash.
    media = [
      entry(hash('a'), 'start', { kind: 'video', content_type: 'video/mp4', width: null, height: null }),
    ];
    await open(`/fitness/exercises/${id}`);
    await expect(page.getByRole('heading', { name: `E2E Media ${p}` })).toBeVisible();
    const video = page.getByTestId('exercise-media-video');
    await expect(video).toBeVisible();
    await expect(video).toHaveAttribute('controls', '');
    await expect(video).not.toHaveAttribute('autoplay');
    await expect(page.getByText('Pictures: this server’s owner (CC BY).')).toBeVisible();

    // Two frames from different sources: the credits name both, whichever frame shows.
    media = [
      entry(hash('b'), 'start', { attribution: 'Photo: Sam' }),
      entry(hash('c'), 'end', { source: 'free-exercise-db', license: 'Unlicense' }),
    ];
    await open(`/fitness/exercises/${id}`);
    const credits = page.getByText('Pictures: Photo: Sam (CC BY); free-exercise-db (public domain).');
    await expect(credits).toBeVisible();
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByRole('group', { name: 'Position' }).getByRole('button', { name: 'End' }).click();
    await expect(page.getByTestId('exercise-media-image')).toHaveAttribute('alt', /End position/);
    await expect(credits).toBeVisible();
  } finally {
    await page.unroute(exercise);
    await page.unroute(files);
  }
});
