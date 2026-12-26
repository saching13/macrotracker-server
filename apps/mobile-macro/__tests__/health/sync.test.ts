import { AppState } from 'react-native';
import {
  deleteEntry,
  importHistory,
  logFoods,
  restoreEntry,
  saveFood,
  updateEntry,
} from '../../src/data/actions';
import { foodById } from '../../src/data/foods';
import { pickFood, pickQuick } from '../../src/data/pick';
import { deleteWeight, logWeight, restoreWeight } from '../../src/data/plan-actions';
import { health_records, log_entries, weight_entries } from '../../src/db/schema';
import { ignoreImports } from '../../src/health/ignored';
import { readDone, sendAgain } from '../../src/health/settings';
import { failure, phoneHealth } from '../../test/health-device';
import { healthPhone, type HealthPhone, ME, mealOf, synced, weightOf } from '../../test/health-sync';
import { sampleRow } from '../../test/rows';

/* What goes to Health and what comes from it, on a Health that keeps records as the real one does. */

const TODAY = '2026-12-20';
const DAY = 86_400_000;
let p: HealthPhone;
beforeEach(async () => {
  p = await healthPhone();
});

const quick = (kcal = 500) => pickQuick({ kcal, protein_g: 30, carb_g: 50, fat_g: 20 });
const log = async (kcal?: number, when = { date: TODAY, time: '08:15' }) =>
  (await logFoods(p.data, [quick(kcal)], when))[0]!;
const old = (row: object) => sampleRow('log_entries', { food_id: null, recipe_id: null, ...row });
const scale = (id: string, daysAgo: number, kg = 80, source = 'com.withings.wiScaleNG') => ({
  id,
  at: new Date(p.at.now.getTime() - daysAgo * DAY).toISOString(),
  kg,
  source,
});
const weighIns = () => p.db.select().from(weight_entries).all();

describe('sending', () => {
  it('sends a meal with its calories, macros, name and local time, once', async () => {
    const foodId = await saveFood(p.data, {
      name: 'Oats',
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 380,
      protein_g: 13,
      carb_g: 60,
      fat_g: 7,
    });
    const [id] = await logFoods(
      p.data,
      [pickFood(foodById(p.data, foodId)!, { label: 'g', base_amount: 1, named: false }, 50)],
      { date: '2026-12-19', time: '07:05' },
    );
    expect(await p.sync()).toMatchObject({ finished: true, denied: [] });
    expect(mealOf(id!)).toEqual({
      kind: 'meal',
      key: `${ME}/${id}`,
      at: new Date(2026, 11, 19, 7, 5).toISOString(),
      meal: 'breakfast',
      name: 'Oats',
      kcal: 190,
      protein_g: 6.5,
      carb_g: 30,
      fat_g: 3.5,
    });
    await p.sync();
    expect(phoneHealth.calls).toHaveLength(1);
    expect(readDone(p.db, ME).at).toBe(p.at.now.toISOString());
  });

  it('sends a weigh-in at its moment, or midday of an earlier day it’s for', async () => {
    const now = await logWeight(p.data, { kg: 80.5 });
    const before = await logWeight(p.data, { kg: 81, date: '2026-12-15' });
    await p.sync();
    expect(weightOf(now)).toMatchObject({ kg: 80.5, at: p.at.now.toISOString() });
    expect(weightOf(before)).toMatchObject({ kg: 81, at: new Date(2026, 11, 15, 12).toISOString() });
  });

  it('writes nothing in the account for it', async () => {
    const id = await log();
    const [w] = [await logWeight(p.data, { kg: 80 })];
    p.writes.length = 0;
    await p.sync();
    expect(p.writes).toEqual([]);
    expect(p.db.select().from(log_entries).all()).toMatchObject([{ id, health_uuid: null }]);
    expect(weighIns()).toMatchObject([{ id: w, health_uuid: null }]);
  });

  it('an edit replaces the record; a delete removes it; Undo brings it back', async () => {
    const id = await log();
    const w = await logWeight(p.data, { kg: 80 });
    await p.sync();
    await updateEntry(p.data, id, { time: '09:30' });
    await p.sync();
    expect(mealOf(id)).toMatchObject({ at: new Date(2026, 11, 20, 9, 30).toISOString() });
    const row = await deleteEntry(p.data, id);
    const weight = await deleteWeight(p.data, w);
    await p.sync();
    expect(phoneHealth.records.size).toBe(0);
    await restoreEntry(p.data, row!);
    await restoreWeight(p.data, weight!);
    await p.sync();
    expect([phoneHealth.meals().length, phoneHealth.weighIns().length]).toEqual([1, 1]);
  });

  it('a renamed food renames its meals; a name that’s missing for now changes nothing', async () => {
    const food = {
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 90,
      protein_g: 1,
      carb_g: 2,
      fat_g: 3,
    };
    const foodId = await saveFood(p.data, { name: 'Bread', ...food });
    const option = { label: 'g', base_amount: 1, named: false };
    const [id] = await logFoods(p.data, [pickFood(foodById(p.data, foodId)!, option, 50)], { time: '08:00' });
    await p.sync();
    await saveFood(p.data, { name: 'Rye Bread', ...food }, foodId);
    await p.sync();
    expect(mealOf(id!)).toMatchObject({ name: 'Rye Bread' });
    await p.data.write([{ table: 'foods', op: 'delete', id: foodId }]);
    await p.sync();
    expect(phoneHealth.calls).toHaveLength(2);
    await updateEntry(p.data, id!, { amount: 60 });
    await p.sync();
    expect(mealOf(id!)).toMatchObject({ name: null, kcal: 54 });
  });

  it('numbers that came back from the server with fewer digits are the same', async () => {
    const id = await log(100 / 3);
    await p.sync();
    const row = p.db.select().from(log_entries).get()!;
    await p.put('log_entries', { ...row, kcal: Number(row.kcal.toPrecision(15)) });
    await p.sync();
    expect(phoneHealth.calls).toEqual([`save meal ${ME}/${id}`]);
  });

  it('leaves out what was made before Health was on, imported days and weigh-ins, and empty entries', async () => {
    await p.put('log_entries', old({ created_at: '2026-12-09T08:00:00.000Z' }));
    await p.put('weight_entries', sampleRow('weight_entries', { created_at: '2026-12-09T08:00:00.000Z' }));
    await p.put(
      'log_entries',
      old({ created_at: '2026-12-15T08:00:00.000Z', kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0 }),
    );
    const plan = {
      days: [{ date: '2026-12-16', kcal: 2000, protein_g: 1, carb_g: 1, fat_g: 1 }],
      weights: [{ date: '2026-12-16', kg: 80 }],
      skippedDays: 0,
      skippedWeights: 0,
      partial: [],
      leftOut: 0,
    };
    expect(await importHistory(p.data, plan, 'MyFitnessPal', [])).toEqual({ days: 1, weights: 1 });
    await p.sync();
    expect(phoneHealth.calls).toEqual([]);
  });

  it('food planned for later goes when its time has come, and one moved to later is taken back', async () => {
    const later = await log(500, { date: TODAY, time: '20:00' });
    const moved = await log();
    await p.sync();
    expect(mealOf(later)).toBeUndefined();
    await updateEntry(p.data, moved, { time: '21:00' });
    await p.sync();
    expect(phoneHealth.records.size).toBe(0);
    p.at.now = new Date(2026, 11, 20, 22, 0);
    await p.sync();
    expect(phoneHealth.meals()).toHaveLength(2);
  });

  it('a clock set back, or a time zone further west, changes nothing that’s there', async () => {
    await log(500, { date: TODAY, time: '17:30' });
    await p.sync();
    p.at.now = new Date(2026, 11, 20, 12, 0);
    await p.sync();
    expect(phoneHealth.calls).toHaveLength(1);
  });

  it('turned off, it leaves what’s there; on again, it keeps that right and sends only what’s new', async () => {
    const first = await log(100);
    await p.sync();
    p.on({ on: false });
    p.at.now = new Date(2026, 11, 21, 9);
    const between = await log(200);
    await updateEntry(p.data, first, { macros: { kcal: 150, protein_g: 1, carb_g: 1, fat_g: 1 } });
    expect(await p.sync()).toBeNull();
    p.at.now = new Date(2026, 11, 21, 10);
    p.on({ since: p.at.now.toISOString() });
    const row = await deleteEntry(p.data, first);
    await p.sync();
    expect(phoneHealth.records.size).toBe(0);
    await restoreEntry(p.data, row!);
    await p.sync();
    expect(mealOf(first)).toMatchObject({ kcal: 150 });
    expect(mealOf(between)).toBeUndefined();
  });

  it('only sends the kinds that are on, and leaves the others alone', async () => {
    const id = await log();
    await p.sync();
    p.on({ writeMeals: false });
    await deleteEntry(p.data, id);
    const w = await logWeight(p.data, { kg: 80 });
    await p.sync();
    expect(mealOf(id)).toBeDefined();
    expect(weightOf(w)).toBeDefined();
    p.on({ writeMeals: true });
    await p.sync();
    expect(mealOf(id)).toBeUndefined();
  });
});

describe('what the old app sent', () => {
  const marked = (id: string, day: number) =>
    old({ id, health_uuid: `mt:${id}`, created_at: new Date(2026, 11, day, 8).toISOString() });

  it('stays the old app’s until Send Again', async () => {
    await p.put('log_entries', marked('before', 1));
    await p.put('log_entries', marked('since', 15));
    const weight = { id: 'w', health_uuid: 'mt:w', created_at: '2026-12-15T08:00:00.000Z' };
    await p.put('weight_entries', sampleRow('weight_entries', weight));
    await p.sync();
    expect(phoneHealth.calls).toEqual([]);
    const own = await log();
    await p.sync();
    phoneHealth.records.clear(); // deleting "MacroTracker" there may take this app's too
    sendAgain(p.data, ME);
    await p.sync();
    for (const id of ['before', 'since', own]) expect(mealOf(id)).toBeDefined();
    expect(weightOf('w')).toBeDefined();
    expect(phoneHealth.records.size).toBe(4);
  });

  it('isn’t this app’s when it’s sent after Send Again: the old app is still on', async () => {
    sendAgain(p.data, ME);
    await p.put('log_entries', marked('later', 25));
    await p.sync();
    expect(phoneHealth.calls).toEqual([]);
  });

  it('one that both sent is taken back here, so it’s there once', async () => {
    const id = await log();
    await p.sync();
    const row = p.db.select().from(log_entries).get()!;
    await p.put('log_entries', { ...row, health_uuid: `mt:${id}` });
    await p.sync();
    expect(mealOf(id)).toBeUndefined();
  });
});

describe('only when the account is whole and this one', () => {
  const nothing = async () => {
    expect(await p.sync()).toBeNull();
    expect(phoneHealth.calls).toEqual([]);
    expect(phoneHealth.read).toEqual([]);
  };
  it('not before the first full sync', async () => {
    await log();
    await p.store.setMeta({ lastSyncedAt: null });
    await nothing();
  });
  it('not on another account’s data', async () => {
    await log();
    await p.store.setMeta({ accountId: 'someone-else' });
    await nothing();
  });
  it('not while the bundled foods’ names are missing', async () => {
    await log();
    p.data.loadingFoods = true;
    await nothing();
  });
  it('not where Health isn’t', async () => {
    await log();
    phoneHealth.state = 'none';
    await nothing();
  });

  it('Reset removes nothing, and what comes back isn’t sent twice', async () => {
    const id = await log();
    await p.sync();
    const row = p.db.select().from(log_entries).get()!;
    await p.store.reset();
    expect(await p.sync()).toBeNull();
    await synced(p.store);
    await p.put('log_entries', row);
    await p.sync();
    expect(phoneHealth.calls).toEqual([`save meal ${ME}/${id}`]);
  });

  it('another account’s records are left alone, also under the same row id', async () => {
    const id = await log(100);
    await p.sync();
    const row = p.db.select().from(log_entries).get()!;
    await p.store.replaceAccount({ accountId: 'other', serverId: 's' });
    await synced(p.store, 'other');
    p.on({}, 'other');
    await p.sync({ accountId: 'other' });
    expect(phoneHealth.calls).toHaveLength(1);
    await p.put('log_entries', { ...row, kcal: 900 });
    await p.sync({ accountId: 'other' });
    expect(mealOf(id)).toMatchObject({ kcal: 100 });
    expect(mealOf(id, 'other')).toMatchObject({ kcal: 900 });
  });

  it('stops before the next record when the account isn’t whole anymore', async () => {
    await log(1);
    await log(2);
    let steps = 0;
    phoneHealth.step = (at) => void (at === 'after' && steps++);
    expect(await p.sync({ goOn: () => steps === 0 })).toMatchObject({ finished: false });
    expect(phoneHealth.calls).toHaveLength(1);
    expect(readDone(p.db, ME).at).toBeNull();
    await p.sync();
    expect(phoneHealth.calls).toHaveLength(2);
  });
});

describe('killed halfway', () => {
  const killedAt = (when: 'before' | 'after') => {
    phoneHealth.step = (at) => {
      if (at !== when) return;
      phoneHealth.step = null;
      throw new Error('killed');
    };
    return expect(p.sync()).rejects.toThrow('killed');
  };

  it.each(['before', 'after'] as const)('%s saving, then deleted: it isn’t left behind', async (when) => {
    const id = await log();
    await killedAt(when);
    await deleteEntry(p.data, id);
    await p.sync();
    expect(phoneHealth.records.size).toBe(0);
  });
  it('after saving an edit that’s then undone: Health has the old numbers again', async () => {
    const id = await log(100);
    await p.sync();
    const macros = (kcal: number) => ({ macros: { kcal, protein_g: 30, carb_g: 50, fat_g: 20 } });
    await updateEntry(p.data, id, macros(200));
    await killedAt('after');
    await updateEntry(p.data, id, macros(100));
    await p.sync();
    expect(mealOf(id)).toMatchObject({ kcal: 100 });
  });
  it('after removing one that’s then restored: it’s sent again', async () => {
    const id = await log();
    await p.sync();
    const row = await deleteEntry(p.data, id);
    await killedAt('after');
    await restoreEntry(p.data, row!);
    await p.sync();
    expect(mealOf(id)).toBeDefined();
  });
});

describe('when Health refuses', () => {
  it('one kind: the other still goes, and the next sync tries again', async () => {
    const [a, b] = [await log(1), await log(2)];
    const w = await logWeight(p.data, { kg: 80 });
    phoneHealth.denied.add('meal');
    expect(await p.sync()).toMatchObject({ denied: ['meal'], failed: { meal: 0, weight: 0 } });
    expect(phoneHealth.calls.filter((c) => c.includes('meal'))).toHaveLength(1);
    expect(weightOf(w)).toBeDefined();
    expect(readDone(p.db, ME).at).toBeNull();
    phoneHealth.denied.clear();
    await p.sync();
    expect([mealOf(a), mealOf(b)].every(Boolean)).toBe(true);
  });
  it('one record: the rest still goes; after five in a row it leaves it for later', async () => {
    for (let i = 1; i <= 8; i++) await log(i);
    let n = 0;
    phoneHealth.step = (at) => {
      if (at === 'before' && ++n === 2) throw failure();
    };
    expect(await p.sync()).toMatchObject({ failed: { meal: 1 } });
    expect(phoneHealth.meals()).toHaveLength(7);
    for (let i = 1; i <= 8; i++) await log(i);
    phoneHealth.calls = [];
    phoneHealth.step = () => {
      throw failure();
    };
    expect(await p.sync()).toMatchObject({ failed: { meal: 5 } });
    expect(phoneHealth.calls).toHaveLength(5);
  });
});

describe('weigh-ins from other apps', () => {
  it('90 days the first time, later since the last sync with two days over', async () => {
    phoneHealth.weights = [scale('A', 3, 80.1), scale('B', 89), scale('C', 91)];
    await p.sync();
    expect(weighIns()).toHaveLength(2);
    expect(weighIns()).toContainEqual(
      expect.objectContaining({
        local_date: '2026-12-17',
        weight_kg: 80.1,
        source: 'import',
        health_uuid: 'A',
        created_at: scale('A', 3).at,
      }),
    );
    const first = p.at.now.getTime();
    p.at.now = new Date(first + DAY);
    await p.sync();
    expect(phoneHealth.read.map((r) => Date.parse(r.from))).toEqual([first - 90 * DAY, first - 2 * DAY]);
    expect(weighIns()).toHaveLength(2);
    expect(phoneHealth.calls).toEqual([]); // and they don't go back
  });

  it('looks back 90 days until one arrives, since iOS doesn’t say when it isn’t allowed', async () => {
    phoneHealth.weights = [scale('A', 60)];
    phoneHealth.denied.add('read');
    await p.sync();
    expect(readDone(p.db, ME)).toEqual({ at: p.at.now.toISOString(), read: null });
    p.at.now = new Date(p.at.now.getTime() + 5 * DAY);
    phoneHealth.denied.clear();
    await p.sync();
    expect(weighIns()).toHaveLength(1);
    expect(readDone(p.db, ME).read).toBe(p.at.now.toISOString());
  });

  it('skips both apps’ own, also under an id made longer, and the same reading', async () => {
    const id = await logWeight(p.data, { kg: 80 });
    const at = weighIns()[0]!.created_at;
    phoneHealth.weights = [
      scale('1', 1, 70, 'com.macrotracker.macro'),
      scale('2', 1, 70, 'com.macrotracker.macro.AB12CD34EF'),
      scale('3', 1, 70, 'com.sachig2013.macrotracker.XYZ'),
      { ...scale('4', 0, 80.001), at },
      { ...scale('5', 1), kg: 0 },
    ];
    await p.sync();
    expect(weighIns().map((w) => w.id)).toEqual([id]);
  });

  it('one deleted here stays away, whether it came from here, the old app or another phone', async () => {
    phoneHealth.weights = [
      scale('mine', 0.5),
      scale('old', 1, 81),
      scale('synced', 1, 82),
      scale('early', 1, 83),
    ];
    ignoreImports(p.db, ['old']);
    const row = (id: string) =>
      sampleRow('weight_entries', { id, source: 'import', health_uuid: id, created_at: scale(id, 1).at });
    await p.put('weight_entries', row('synced'));
    p.on({ on: false });
    await p.put('weight_entries', row('early'));
    await deleteWeight(p.data, 'early'); // before Health was on here
    p.on();
    await p.sync();
    expect(
      weighIns()
        .map((w) => w.health_uuid)
        .sort(),
    ).toEqual(['mine', 'synced']);
    await p.data.write(weighIns().map((w) => ({ table: 'weight_entries', op: 'delete', id: w.id })));
    await p.sync();
    expect(weighIns()).toEqual([]);
  });

  it('one deleted on another phone stays away: a first read goes on from the newest the account has', async () => {
    phoneHealth.weights = [scale('deleted there', 10), scale('kept', 5, 81), scale('new', 1, 82)];
    const row = (id: string, uuid: string, daysAgo: number) =>
      sampleRow('weight_entries', {
        id,
        source: 'import',
        health_uuid: uuid,
        created_at: scale(id, daysAgo).at,
      });
    await p.put('weight_entries', row('k', 'kept', 5));
    await p.put('weight_entries', row('s', 'mt:sent by the old app', 0));
    await p.sync();
    expect(
      weighIns()
        .map((w) => w.health_uuid)
        .sort(),
    ).toEqual(['kept', 'mt:sent by the old app', 'new']);
  });

  it('says whether reading isn’t allowed or went wrong', async () => {
    phoneHealth.readFails = 'denied';
    expect(await p.sync()).toMatchObject({ unread: 'denied' });
    phoneHealth.readFails = 'failed';
    expect(await p.sync()).toMatchObject({ unread: 'failed' });
    phoneHealth.readFails = null;
    expect(await p.sync()).toMatchObject({ unread: null });
  });

  it('isn’t read while the app is away, when the phone may refuse', async () => {
    phoneHealth.weights = [scale('A', 1)];
    const was = AppState.currentState;
    AppState.currentState = 'background';
    try {
      expect(await p.sync()).toMatchObject({ unread: null });
      expect(phoneHealth.read).toEqual([]);
    } finally {
      AppState.currentState = was;
    }
    await p.sync();
    expect(weighIns()).toHaveLength(1);
  });

  it('two phones that read the same one make one row', async () => {
    const uuid = '0A1B2C3D-0000-4000-8000-00000000000F';
    phoneHealth.weights = [scale(uuid, 1)];
    await p.sync();
    expect(weighIns()).toMatchObject([{ id: uuid.toLowerCase(), health_uuid: uuid }]);
  });

  it('off, nothing is read', async () => {
    p.on({ readWeight: false });
    await p.sync();
    expect(phoneHealth.read).toEqual([]);
  });
});

it('thousands from a backup: the screen gets its turn between them, and nothing goes twice', async () => {
  const rows = Array.from({ length: 3000 }, (_, i) =>
    old({ id: `e${i}`, kcal: 1 + i, created_at: new Date(2026, 11, 11, 0, 0, i).toISOString() }),
  );
  await p.data.write(rows.map((row) => ({ table: 'log_entries', op: 'upsert', row })) as never);
  phoneHealth.step = (at) => (at === 'before' ? new Promise((r) => setImmediate(r)) : undefined);
  let turns = 0;
  const count = () => {
    turns++;
    screen = setImmediate(count);
  };
  let screen = setImmediate(count);
  expect(await p.sync()).toMatchObject({ finished: true });
  clearImmediate(screen);
  expect(turns).toBeGreaterThanOrEqual(3000);
  expect(phoneHealth.records.size).toBe(3000);
  phoneHealth.calls = [];
  await p.sync();
  expect(phoneHealth.calls).toEqual([]);
  expect(p.db.select().from(health_records).all()).toHaveLength(3000);
});
