import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncRow, SyncTable } from '@macrotracker/shared';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert, type AlertButton, Pressable } from 'react-native';
import { food_servings, foods, log_entries, reference_stars } from '../src/db/schema';
import { macroDomain } from '../src/sync/domain';
import { ACCOUNT, openDb, startSignedIn } from './app';
import { doubleTap } from './kit';
import { sampleRow } from './rows';

/*
 * For tests of Log Food and what it opens: the whole app at an address, with
 * plain time wheels instead of the system's (and `kit` for its other parts), and Open Food Facts answered by the test.
 */

/** Picks 6:45 PM when pressed. */
export const DateTimePicker = ({ onValueChange }: { onValueChange: (e: object, d: Date) => void }) => (
  <Pressable accessibilityLabel="wheels" onPress={() => onValueChange({}, new Date(2000, 0, 1, 18, 45))} />
);

/** Open Food Facts' answers, by a part of the address; anything else is offline. */
export type Net = Record<string, () => Promise<{ status?: number; body?: unknown }>>;
export let asked: string[] = [];
export function answer(net: Net): void {
  global.fetch = jest.fn(async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('openfoodfacts')) asked.push(url);
    const key = Object.keys(net).find((k) => url.includes(k));
    if (!key) throw new TypeError('Network request failed');
    const { status = 200, body } = await net[key]!();
    return { status, json: () => Promise.resolve(body) } as Response;
  });
}
export const hit = (code: string, name: string, over: object = {}) => ({
  code,
  product_name: name,
  nutriments: { 'energy-kcal_100g': 60, proteins_100g: 10, carbohydrates_100g: 4, fat_100g: 1, ...over },
});

export type Seed = { [T in SyncTable]?: Record<string, unknown>[] };
/** An empty account on this phone, signed in, then these rows. */
export async function seed(rows: Seed = {}): Promise<void> {
  asked = [];
  answer({});
  startSignedIn(true);
  const db = await openDb();
  const store = new SqliteStore(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  await store.reset();
  db.delete(reference_stars).run();
  const writes = (Object.keys(rows) as SyncTable[]).flatMap((table) =>
    rows[table]!.map((r) => ({
      table,
      op: 'upsert' as const,
      row: sampleRow(table, r) as SyncRow<SyncTable>,
    })),
  );
  await store.write(writes as Parameters<typeof store.write>[0], { accountId: ACCOUNT });
}

export const entries = async () => (await openDb()).select().from(log_entries).all();
export const savedFoods = async () => (await openDb()).select().from(foods).all();
export const savedServings = async () => (await openDb()).select().from(food_servings).all();

export const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
/** renderRouter's timers are fake. */
export async function openApp(url: string) {
  const app = await renderRouter('./app', { initialUrl: url });
  await wait(100);
  return app;
}
export const button = (name: string | RegExp) => screen.getAllByRole('button', { name }).at(-1)!;
export async function press(name: string | RegExp) {
  await fireEvent.press(button(name));
  await wait(50);
}
export async function type(label: string | RegExp, text: string) {
  await fireEvent.changeText(screen.getAllByLabelText(label).at(-1)!, text);
  await wait(50);
}
/** Two taps before the screen has drawn again. */
export async function doublePress(name: string | RegExp) {
  await act(async () => doubleTap(button(name)));
  await wait(50);
}

/** Answers the system's alerts with this button, and keeps their titles. */
export function answerAlerts(choose: string) {
  const titles: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons?: AlertButton[]) => {
    titles.push(title ?? '');
    buttons?.find((b) => b.text === choose)?.onPress?.();
  });
  return titles;
}
