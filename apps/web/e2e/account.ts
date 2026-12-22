import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const password = process.env.E2E_PASSWORD ?? 'e2e-password-1234';

export const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface Account {
  email: string;
  headers: { authorization: string };
  recipes: { id: string; name: string }[];
}

/**
 * A new account with two weeks of weigh-ins, a plan whose check-in is due, one
 * logged entry and as many recipes as asked for. Its own, so a test can change
 * it whatever ran before.
 */
export async function newAccount(
  request: APIRequestContext,
  { mass = 'kg', energy = 'kcal', recipes: count = 1 } = {},
): Promise<Account> {
  const email = `e2e-${randomUUID()}@example.test`;
  const made = await request.post('/v1/auth/signup', {
    data: { email, password, device: { name: 'e2e phone', platform: 'other' }, client: 'app' },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { access_token } = (await made.json()) as { access_token: string };
  const headers = { authorization: `Bearer ${access_token}` };

  const now = new Date().toISOString();
  const start = `${daysAgo(14)}T08:00:00.000Z`;
  const goalId = randomUUID();
  const foodId = randomUUID();
  const recipes = Array.from({ length: count }, (_, i) => ({
    id: randomUUID(),
    name: `Lentil soup ${String(i + 1).padStart(2, '0')} ${email.slice(4, 10)}`,
  }));
  const rows: { table: string; row: Record<string, unknown> }[] = [
    {
      table: 'user_profile',
      row: {
        id: 'me',
        sex: 'male',
        birth_date: '1990-04-12',
        height_cm: 182,
        activity_seed: 'moderately_active',
        unit_mass: mass,
        unit_energy: energy,
        created_at: now,
      },
    },
    {
      table: 'goals',
      row: {
        id: goalId,
        goal_type: 'lose',
        start_date: daysAgo(14),
        start_weight_kg: 82,
        target_weight_kg: 76,
        rate_value: 0.25,
        rate_unit: 'mass_per_week',
        status: 'active',
        created_at: now,
        ended_at: null,
      },
    },
    {
      table: 'programs',
      row: {
        id: randomUUID(),
        goal_type: 'lose',
        rate_value: 0.25,
        rate_unit: 'mass_per_week',
        diet_style: 'custom',
        protein_policy: 'g_per_kg_bodyweight',
        custom_protein_pct: 30,
        custom_carb_pct: 40,
        custom_fat_pct: 30,
        program_style: 'coached',
        macro_style: 'custom',
        protein_level: 'moderate',
        day_plan: null,
        calorie_floor: 'standard',
        training: 'none',
        goal_id: goalId,
        started_at: start,
        active: 1,
      },
    },
    ...[1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      table: 'targets',
      row: {
        id: randomUUID(),
        effective_date: daysAgo(14),
        kcal: 2400,
        protein_g: 180,
        carb_g: 240,
        fat_g: 80,
        expenditure_estimate: 2675,
        generated_at: start,
        reason: 'initial',
        weekday,
      },
    })),
    ...Array.from({ length: 14 }, (_, i) => ({
      table: 'weight_entries',
      row: {
        id: randomUUID(),
        local_date: daysAgo(14 - i),
        weight_kg: 82 - i * 0.07,
        source: 'manual',
        health_uuid: null,
        created_at: now,
      },
    })),
    {
      table: 'foods',
      row: {
        id: foodId,
        name: 'Red lentils, cooked',
        brand: null,
        barcode: null,
        serving_qty: 100,
        serving_unit: 'g',
        kcal_per_serving: 116,
        protein_g: 9,
        carb_g: 20,
        fat_g: 0.4,
        fiber_g: 8,
        saturated_fat_g: null,
        trans_fat_g: null,
        cholesterol_mg: null,
        sodium_mg: null,
        sugar_g: null,
        source: 'custom',
        is_favorite: 0,
      },
    },
    ...recipes.flatMap((r) => [
      {
        table: 'recipes',
        row: {
          ...r,
          total_kcal: 696,
          total_protein_g: 54,
          total_carb_g: 120,
          total_fat_g: 2.4,
          created_at: now,
          servings: 3,
          total_weight_g: 600,
        },
      },
      {
        table: 'recipe_items',
        row: { id: `${r.id}_${foodId}`, recipe_id: r.id, food_id: foodId, quantity: 600 },
      },
    ]),
  ];
  const synced = await request.post('/macro/v1/sync/bootstrap', {
    headers,
    data: { schema_version: 11, rows },
  });
  expect(synced.ok(), await synced.text()).toBe(true);
  const logged = await request.post('/macro/v1/entries', {
    headers,
    data: { date: daysAgo(0), time: '08:15', food_id: foodId, quantity: 150 },
  });
  expect(logged.ok(), await logged.text()).toBe(true);
  return { email, headers, recipes };
}

/** Signs in on the current page's sign-in form, or from the start page. */
export async function signInAs(page: Page, email: string) {
  await page.goto('/macro');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
