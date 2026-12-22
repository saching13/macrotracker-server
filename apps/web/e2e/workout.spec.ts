import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import { type Account, daysAgo, newAccount, signInAs } from './account';

/** The Workout page and the schedule: what they show, and what each menu does to the account. */

interface Row {
  id: string;
  title: string;
  position: number;
  folder_id?: string | null;
}
interface Schedule {
  schedule: { mode: string; week_start: string; slots: { slot: number; routine_id: string | null }[] } | null;
  moves: { id: string; from_date: string; to_date: string }[];
}

const inDays = (n: number) => daysAgo(-n);
/** 1 = Monday … 7 = Sunday. */
const weekday = (n = 0) => new Date(`${inDays(n)}T12:00:00Z`).getUTCDay() || 7;
const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** "Mon, Dec 21". */
const dateText = (d: string) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${d}T00:00:00Z`));

function as(request: APIRequestContext, { headers }: Account) {
  const send = async (method: string, path: string, data?: unknown) => {
    const r = await request.fetch(`/fitness/v1${path}`, { method, headers, data });
    expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBe(true);
    return r;
  };
  const get = async <T>(path: string) => (await (await send('GET', path)).json()) as T;
  const inOrder = (rows: Row[]) => rows.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
  return {
    send,
    folder: async (title: string, position: number) => {
      const id = randomUUID();
      await send('POST', '/routine-folders', { id, title, position });
      return id;
    },
    routine: async (title: string, position: number, folder_id: string | null = null, sets = 0) => {
      const id = randomUUID();
      const exercise_id = randomUUID();
      if (sets > 0) {
        await send('POST', '/exercises', {
          id: exercise_id,
          title: `${title} press`,
          type: 'weight_reps',
          equipment: 'barbell',
          primary_muscle: 'chest',
        });
      }
      const exercises =
        sets > 0 ? [{ exercise_id, sets: Array.from({ length: sets }, () => ({ type: 'normal' })) }] : [];
      await send('POST', '/routines', { id, title, position, folder_id, exercises });
      return id;
    },
    weekly: (slots: { slot: number; routine_id: string | null }[]) =>
      send('PUT', '/schedule', { mode: 'weekly', week_start: 'mon', slots }),
    routines: async () => inOrder((await get<{ routines: Row[] }>('/routines')).routines),
    folders: async () => inOrder((await get<{ folders: Row[] }>('/routine-folders')).folders),
    schedule: () => get<Schedule>('/schedule'),
  };
}

async function openAt(page: Page, account: Account, path: string) {
  await signInAs(page, account.email);
  await page.waitForLoadState('networkidle');
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

const titles = (rows: Row[]) => rows.map((r) => r.title);
const routines = (page: Page) => page.getByTestId('routine');
const names = (page: Page) => routines(page).locator('a:first-child > span:first-child');
const options = (page: Page, name: string) =>
  page.getByRole('button', { name: `${name} options`, exact: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const folderLine = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} \\d`) });
const pick = async (page: Page, menu: Locator, name: string) => {
  await menu.click();
  await item(page, name).click();
};
const searchOf = async (link: Locator) =>
  Object.fromEntries(new URL((await link.getAttribute('href'))!, 'http://x').searchParams);

test('today’s session: Start, Move, moving it again, and Put Back', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const push = await server.routine('Push A', 0, null, 3);
  await server.weekly([{ slot: weekday(), routine_id: push }]);
  await openAt(page, account, '/fitness');

  await expect(page.getByTestId('next-session')).toHaveText('Push A');
  const card = page.getByRole('region', { name: 'Next Session' });
  await expect(card).toContainText('Today');
  await expect(card).toContainText('1 exercise · 3 sets');
  await expect(page.getByRole('link', { name: 'Schedule 1 day a week' })).toBeVisible();
  const start = card.getByRole('link', { name: 'Start Workout' });
  expect(await searchOf(start)).toEqual({ routine: push, slot: String(weekday()), date: inDays(0) });

  const menu = page.getByRole('button', { name: 'Session options' });
  const sheet = page.getByRole('dialog', { name: 'Move Session' });
  await pick(page, menu, 'Move…');
  await sheet.getByRole('button', { name: 'Tomorrow' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(card).toContainText('Tomorrow');
  await expect(card).toContainText('Moved from today');
  await expect(menu).toBeFocused();
  const [move] = (await server.schedule()).moves;
  expect(move).toMatchObject({ from_date: inDays(0), to_date: inDays(1) });
  // Not today: logged without a date, which would be in the future.
  expect(await searchOf(card.getByRole('link', { name: 'Log Workout' }))).toEqual({
    routine: push,
    slot: String(weekday()),
  });

  await pick(page, menu, 'Move…');
  await sheet.getByRole('button', { name: dateText(inDays(3)) }).click();
  await expect(card).toContainText(dateText(inDays(3)));
  expect((await server.schedule()).moves).toEqual([{ ...move, to_date: inDays(3) }]);

  await pick(page, menu, 'Put Back to Today');
  await expect(start).toBeVisible();
  expect((await server.schedule()).moves).toEqual([]);

  // Moved back from the sheet, no move is left either.
  await pick(page, menu, 'Move…');
  await sheet.getByRole('button', { name: 'Tomorrow' }).click();
  await expect(card).toContainText('Moved from today');
  await pick(page, menu, 'Move…');
  await sheet.getByRole('button', { name: 'Today' }).click();
  await expect(start).toBeVisible();
  expect((await server.schedule()).moves).toEqual([]);

  await start.click();
  await expect(page).toHaveURL(/\/fitness\/workouts\/new\?/);
});

test('an overdue rotation session is moved by the day it was due', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const a = await server.routine('Day A', 0);
  const b = await server.routine('Day B', 1);
  await server.send('PUT', '/schedule', {
    mode: 'rotation',
    slots: [
      { slot: 0, routine_id: a },
      { slot: 1, routine_id: b },
    ],
  });
  await server.send('POST', '/workouts', {
    id: randomUUID(),
    title: 'Day A',
    routine_id: a,
    local_date: daysAgo(4),
    started_at: `${daysAgo(4)}T12:00:00.000Z`,
    ended_at: `${daysAgo(4)}T13:00:00.000Z`,
  });
  // The same day moved twice, by two phones: moving it again leaves one.
  for (const to of [1, 2]) {
    await server.send('POST', '/schedule/moves', { from_date: daysAgo(3), to_date: inDays(to) });
  }
  await openAt(page, account, '/fitness');
  const card = page.getByRole('region', { name: 'Next Session' });
  await expect(page.getByRole('link', { name: 'Schedule 2-day rotation' })).toBeVisible();
  await expect(card).toContainText('Day B');
  await expect(card).toContainText(`Moved from ${dateText(daysAgo(3))}`);
  await pick(page, page.getByRole('button', { name: 'Session options' }), 'Move…');
  await page.getByRole('dialog').getByRole('button', { name: 'Tomorrow' }).click();
  await expect(card).toContainText('Tomorrow');
  const { moves } = await server.schedule();
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({ from_date: daysAgo(3), to_date: inDays(1) });
  await pick(page, page.getByRole('button', { name: 'Session options' }), 'Put Back to Today');
  await expect(card.getByRole('link', { name: 'Start Workout' })).toBeVisible();
  expect((await server.schedule()).moves).toEqual([]);
});

test('a new account: no card, no routines, and a way to start each', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  await openAt(page, account, '/fitness');
  await expect(page.getByText('No routines yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Plan a Schedule' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Next Session' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Log a Workout' })).toHaveAttribute(
    'href',
    '/fitness/workouts/new',
  );
  await pick(page, page.getByRole('button', { name: 'New', exact: true }), 'New Routine');
  await expect(page).toHaveURL(/\/fitness\/routines\/new$/);

  // A schedule with only rest days.
  await server.weekly([]);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness');
  await expect(page.getByText('Nothing planned in the next 4 weeks.')).toBeVisible();
  await page.getByRole('link', { name: 'Schedule', exact: true }).click();
  await expect(page.getByText('Make a routine first: a schedule plans your routines.')).toBeVisible();
});

test('the last 7 days can be read out', async ({ page, request }) => {
  const account = await newAccount(request);
  await as(request, account).send('POST', '/workouts', {
    id: randomUUID(),
    title: 'Run',
    local_date: daysAgo(2),
    started_at: `${daysAgo(2)}T12:00:00.000Z`,
    ended_at: `${daysAgo(2)}T13:00:00.000Z`,
  });
  await openAt(page, account, '/fitness');
  const days = page.getByRole('region', { name: 'Last 7 Days' }).getByRole('listitem');
  await expect(days).toHaveCount(7);
  await expect(days.nth(4)).toContainText(`${dateText(daysAgo(2))}: 1 workout`);
  await expect(days.nth(6)).toContainText('Today: no workout');
});

test('folders open and close, and stay so', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const first = await server.folder('Upper', 0);
  const second = await server.folder('Travel', 1);
  await server.routine('Bench day', 0, first);
  const hotel = await server.routine('Hotel gym', 0, second);
  await server.routine('Loose one', 0);
  await server.send('POST', '/workouts', {
    id: randomUUID(),
    title: 'Hotel gym',
    routine_id: hotel,
    local_date: daysAgo(1),
    started_at: `${daysAgo(1)}T12:00:00.000Z`,
    ended_at: `${daysAgo(1)}T13:00:00.000Z`,
  });
  await openAt(page, account, '/fitness');
  // The first time: the folder of the routine done last.
  await expect(names(page)).toHaveText(['Hotel gym']);
  await expect(folderLine(page, 'Travel')).toHaveAttribute('aria-expanded', 'true');
  await expect(folderLine(page, 'Upper')).toHaveAttribute('aria-expanded', 'false');
  await expect(options(page, 'Not in a Folder folder')).toHaveCount(0);

  await folderLine(page, 'Travel').click();
  await folderLine(page, 'Upper').focus();
  await page.keyboard.press('Enter');
  await folderLine(page, 'Not in a Folder').click();
  await expect(names(page)).toHaveText(['Bench day', 'Loose one']);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(names(page)).toHaveText(['Bench day', 'Loose one']);
});

test('a routine: opened, started, moved, put in a folder and deleted', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const a = await server.routine('Alpha', 0, null, 1);
  await server.routine('Bravo', 5);
  await server.routine('Charlie', 7);
  await openAt(page, account, '/fitness');
  await expect(names(page)).toHaveText(['Alpha', 'Bravo', 'Charlie']);
  await expect(routines(page).first()).toContainText('1 exercise · 1 set');
  await expect(routines(page).last()).toContainText('0 exercises · 0 sets');
  await expect(page.getByRole('link', { name: 'Start Alpha' })).toHaveAttribute(
    'href',
    `/fitness/workouts/new?routine=${a}`,
  );

  await options(page, 'Alpha').click();
  await expect(item(page, 'Move Up')).toBeDisabled();
  await item(page, 'Move Down').click();
  await expect(names(page)).toHaveText(['Bravo', 'Alpha', 'Charlie']);
  await expect(options(page, 'Alpha')).toBeFocused();
  await expect.poll(async () => titles(await server.routines())).toEqual(['Bravo', 'Alpha', 'Charlie']);
  await expect.poll(async () => (await server.routines()).map((r) => r.position)).toEqual([0, 1, 2]);

  const travel = await server.folder('Travel', 0);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await folderLine(page, 'Not in a Folder').click();
  await pick(page, options(page, 'Alpha'), 'Move to Folder');
  const sheet = page.getByRole('dialog', { name: 'Move to Folder' });
  await expect(sheet.getByText('Not in a Folder')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Not in a Folder' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Travel' }).click();
  await expect(folderLine(page, 'Travel')).toHaveAccessibleName('Travel 1 routine');
  await expect(options(page, 'Alpha')).toBeFocused();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => (await server.routines()).find((r) => r.id === a)?.folder_id).toBe(travel);

  await pick(page, options(page, 'Charlie'), 'Delete Routine');
  const ask = page.getByRole('alertdialog', { name: 'Delete “Charlie”?' });
  await expect(ask).toContainText('Workouts done from it are kept.');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await pick(page, options(page, 'Charlie'), 'Delete Routine');
  await ask.getByRole('button', { name: 'Delete Routine' }).click();
  await expect(options(page, 'Charlie')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  expect(titles(await server.routines()).sort()).toEqual(['Alpha', 'Bravo']);

  await pick(page, options(page, 'Bravo'), 'Edit');
  await expect(page).toHaveURL(/\/fitness\/routines\/[0-9a-f-]+$/);
});

test('two quick moves both count, on a slow server', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  for (const [i, t] of ['One', 'Two', 'Three', 'Four'].entries()) await server.routine(t, i);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/fitness/v1/routines/*', async (r) => {
    if (r.request().method() === 'PATCH') await held;
    await r.continue();
  });
  await openAt(page, account, '/fitness');
  await pick(page, options(page, 'One'), 'Move Down');
  await expect(names(page)).toHaveText(['Two', 'One', 'Three', 'Four']);
  await pick(page, options(page, 'One'), 'Move Down');
  await expect(names(page)).toHaveText(['Two', 'Three', 'One', 'Four']);
  answer();
  await expect.poll(async () => titles(await server.routines())).toEqual(['Two', 'Three', 'One', 'Four']);
  await page.waitForLoadState('networkidle');
  await expect(names(page)).toHaveText(['Two', 'Three', 'One', 'Four']);
});

test('a move that fails goes back, and says so', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  await server.routine('One', 0);
  await server.routine('Two', 1);
  await page.route('**/fitness/v1/routines/*', (r) =>
    r.request().method() === 'PATCH'
      ? r.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'Something went wrong', request_id: 'x' } },
        })
      : r.fallback(),
  );
  await openAt(page, account, '/fitness');
  await pick(page, options(page, 'One'), 'Move Down');
  await expect(page.getByRole('alert')).toHaveText('Something went wrong');
  await expect(names(page)).toHaveText(['One', 'Two']);
});

test('two quick moves, the first of which fails: it is still said', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  for (const [i, t] of ['Alpha', 'Bravo', 'Charlie'].entries()) await server.routine(t, i);
  await openAt(page, account, '/fitness');
  let failed = false;
  await page.route('**/fitness/v1/routines/*', async (route) => {
    if (route.request().method() !== 'PATCH' || failed) return route.continue();
    failed = true;
    await new Promise((done) => setTimeout(done, 800));
    await route.fulfill({
      status: 500,
      json: { error: { code: 'internal', message: 'Broken', request_id: 'x' } },
    });
  });
  await pick(page, options(page, 'Charlie'), 'Move Up');
  await pick(page, options(page, 'Charlie'), 'Move Up');
  await expect.poll(async () => titles(await server.routines())).toEqual(['Alpha', 'Charlie', 'Bravo']);
  await page.waitForLoadState('networkidle');
  await expect(names(page)).toHaveText(['Alpha', 'Charlie', 'Bravo']);
  await expect(page.getByRole('alert')).toBeVisible();
});

test('Save with nothing changed plans nothing; a move left unsent is not dropped', async ({
  page,
  request,
}) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const id = await server.routine('Alpha', 0);
  const puts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/schedule')) puts.push(r.url());
  });
  await openAt(page, account, '/fitness/schedule');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  expect(puts).toEqual([]);

  const res = await request.put('/fitness/v1/schedule', {
    headers: account.headers,
    data: { mode: 'weekly', week_start: 'mon', slots: [{ slot: 1, routine_id: id }] },
  });
  expect(res.ok()).toBe(true);
  await page.waitForLoadState('networkidle');
  await page.goto('/fitness/schedule');
  await page.getByLabel('From').fill('2026-12-07');
  await page.getByLabel('To').fill('2026-12-08');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('Move');
  await expect(page.getByLabel('From')).toHaveValue('2026-12-07');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
});

test('a folder: made, renamed, moved, filled and deleted', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const upper = await server.folder('Upper', 0);
  await server.routine('Bench day', 0, upper);
  await openAt(page, account, '/fitness');

  await pick(page, page.getByRole('button', { name: 'New', exact: true }), 'New Folder');
  const sheet = page.getByRole('dialog');
  const save = sheet.getByRole('button', { name: 'Save' });
  await expect(sheet.getByLabel('Name')).toBeFocused();
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Name').fill('  ');
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Name').fill(' Travel ');
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(folderLine(page, 'Travel')).toHaveAccessibleName('Travel 0 routines');
  expect(titles(await server.folders())).toEqual(['Upper', 'Travel']);

  const travel = (await server.folders())[1]!.id;
  await pick(page, options(page, 'Travel folder'), 'Rename');
  await expect(sheet.getByLabel('Name')).toHaveValue('Travel');
  await sheet.getByLabel('Name').fill('Hotels');
  await save.click();
  await expect(folderLine(page, 'Hotels')).toBeVisible();
  await pick(page, options(page, 'Hotels folder'), 'Move Up');
  await expect.poll(async () => titles(await server.folders())).toEqual(['Hotels', 'Upper']);
  await options(page, 'Hotels folder').click();
  await expect(item(page, 'Move Up')).toBeDisabled();
  await item(page, 'New Routine').click();
  await expect(page).toHaveURL(new RegExp(`/fitness/routines/new\\?folder=${travel}$`));
  await page.goBack();

  await pick(page, options(page, 'Upper folder'), 'Delete Folder');
  const ask = page.getByRole('alertdialog', { name: 'Delete the folder “Upper”?' });
  await expect(ask).toContainText('Its routines are kept.');
  await ask.getByRole('button', { name: 'Delete Folder' }).click();
  // The folder was open, so what was in it still shows.
  await expect(folderLine(page, 'Not in a Folder')).toHaveAttribute('aria-expanded', 'true');
  await expect(names(page)).toHaveText(['Bench day']);
  expect((await server.routines())[0]!.folder_id).toBeNull();
});

test('a weekly plan, and leaving it unsaved', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const push = await server.routine('Push', 0);
  const pull = await server.routine('Pull', 1);
  await openAt(page, account, '/fitness');
  await page.getByRole('link', { name: 'Plan a Schedule' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Schedule' })).toBeVisible();
  await expect(page.getByText('Moved Sessions')).toHaveCount(0);

  await page.getByLabel('Week Starts On').selectOption({ label: 'Sunday' });
  const days = page.getByRole('region', { name: 'Week', exact: true }).getByRole('combobox');
  await expect(days.first()).toHaveAccessibleName('Sunday');
  await page.getByRole('button', { name: 'Cancel' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Discard Changes?' });
  await ask.getByRole('button', { name: 'Cancel' }).click();

  const [today, later] = [weekday(), weekday(2)];
  await page.getByLabel(DAYS[today]!, { exact: true }).selectOption({ label: 'Push' });
  await page.getByLabel(DAYS[later]!, { exact: true }).selectOption({ label: 'Pull' });
  // The other plan is kept while looking at this one, and only the one shown is saved.
  await page.getByRole('button', { name: 'Rotation' }).click();
  await page.getByRole('button', { name: 'Add Day' }).click();
  await page.getByRole('button', { name: 'Weekly' }).click();
  await expect(page.getByLabel(DAYS[today]!, { exact: true })).toHaveValue(push);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('next-session')).toHaveText('Push');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Schedule 2 days a week' })).toBeVisible();
  const { schedule } = await server.schedule();
  expect(schedule).toMatchObject({ mode: 'weekly', week_start: 'sun' });
  expect(schedule!.slots).toEqual(
    [
      { slot: today, routine_id: push },
      { slot: later, routine_id: pull },
    ].sort((a, b) => a.slot - b.slot),
  );
});

test('a rotation: days added, moved and removed', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const a = await server.routine('Day A', 0);
  const b = await server.routine('Day B', 1);
  await openAt(page, account, '/fitness/schedule');
  await page.getByRole('button', { name: 'Rotation' }).click();
  const add = page.getByRole('button', { name: 'Add Day' });
  for (let i = 0; i < 4; i++) await add.click();
  const day = (n: number) => page.getByLabel(`Day ${n}`, { exact: true });
  await day(2).selectOption({ label: 'Rest' });
  await day(3).selectOption({ label: 'Day B' });
  await options(page, 'Day 1').click();
  await expect(item(page, 'Move Up')).toBeDisabled();
  await page.keyboard.press('Escape');
  await pick(page, options(page, 'Day 3'), 'Move Up');
  await expect(day(2)).toHaveValue(b);
  await expect(options(page, 'Day 2')).toBeFocused();
  await pick(page, options(page, 'Day 4'), 'Remove Day');
  await expect(day(4)).toHaveCount(0);
  await expect(options(page, 'Day 3')).toBeFocused();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('link', { name: 'Schedule 3-day rotation' })).toBeVisible();
  const { schedule } = await server.schedule();
  expect(schedule!.mode).toBe('rotation');
  expect(schedule!.slots).toEqual([
    { slot: 0, routine_id: a },
    { slot: 1, routine_id: b },
    { slot: 2, routine_id: null },
  ]);
});

test('moved sessions save at once and leave the rest of the page alone', async ({ page, request }) => {
  const account = await newAccount(request);
  const server = as(request, account);
  const push = await server.routine('Push', 0);
  const gone = await server.routine('Gone', 1);
  await server.weekly([
    { slot: 1, routine_id: push },
    { slot: 3, routine_id: gone },
  ]);
  await server.send('DELETE', `/routines/${gone}`);
  const old = { from_date: daysAgo(40), to_date: daysAgo(39) };
  await server.send('POST', '/schedule/moves', old);
  await openAt(page, account, '/fitness/schedule');
  // A day whose routine was deleted is a rest day.
  await expect(page.getByLabel('Wednesday', { exact: true }).locator('option:checked')).toHaveText('Rest');
  await expect(page.getByText(dateText(old.from_date))).toHaveCount(0);

  await page.getByLabel('Friday', { exact: true }).selectOption({ label: 'Push' });
  const move = page.getByRole('button', { name: 'Move', exact: true });
  await expect(move).toBeDisabled();
  await page.getByLabel('From', { exact: true }).fill(inDays(1));
  await page.getByLabel('To', { exact: true }).fill(inDays(1));
  await expect(move).toBeDisabled();
  await page.getByLabel('To', { exact: true }).fill(inDays(3));
  await move.click();
  const text = `${dateText(inDays(1))} → ${dateText(inDays(3))}`;
  await expect(page.getByText(text)).toBeVisible();
  expect((await server.schedule()).moves.at(-1)).toMatchObject({
    from_date: inDays(1),
    to_date: inDays(3),
  });
  await expect(page.getByLabel('Friday', { exact: true })).toHaveValue(push);

  await page.getByRole('button', { name: `Undo ${text}` }).click();
  await expect(page.getByText(text)).toHaveCount(0);
  expect((await server.schedule()).moves).toHaveLength(1);
  await expect(page.getByLabel('Friday', { exact: true })).toHaveValue(push);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  expect((await server.schedule()).schedule!.slots).toEqual([
    { slot: 1, routine_id: push },
    { slot: 5, routine_id: push },
  ]);
});

test('what Home had that Workout doesn’t is on Progress', async ({ page, request }) => {
  await openAt(page, await newAccount(request), '/fitness/progress');
  await expect(page.getByTestId('profile-header')).toContainText('Week streak');
  for (const name of ['Training', 'This week by muscle', 'Recent records']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('main').getByRole('link', { name: 'Measures' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Calendar' }).click();
  await expect(page).toHaveURL(/\/fitness\/calendar$/);
});
