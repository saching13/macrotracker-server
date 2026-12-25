import { drizzle } from 'drizzle-orm/sql-js';
import { readOldApp } from '../../src/move/old-app';
import { loadSql, oldApp } from '../../test/old-app';
import { sampleRow } from '../../test/rows';

/* Which files are read, and what's taken from them. */

const titleOf = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as { title?: string }).title;
  }
  return 'read';
};

it('reads the old app’s own database', async () => {
  const old = await oldApp();
  expect(titleOf(() => readOldApp(old.db))).toBe('read');
});

it.each([
  [10, 'The Old App Is Out of Date'],
  [12, 'The Old App Is Newer Than This One'],
])('refuses schema %i and says which app to update', async (version, title) => {
  const old = await oldApp();
  old.run(`pragma user_version = ${version}`);
  expect(titleOf(() => readOldApp(old.db))).toBe(title);
});

it('refuses another app’s database, and one that’s damaged', async () => {
  const SQL = await loadSql();
  const other = new SQL.Database();
  other.run('create table notes (id text)');
  other.run('pragma user_version = 11');
  expect(titleOf(() => readOldApp(drizzle(other)))).toBe('This Isn’t the Old App’s Data');

  const garbage = new SQL.Database(new Uint8Array(8192).fill(7));
  expect(titleOf(() => readOldApp(drizzle(garbage)))).toBe('The Old App’s Data Couldn’t Be Read');

  const old = await oldApp();
  for (let i = 0; i < 400; i++) old.put('log_entries', sampleRow('log_entries'));
  const bytes = old.bytes();
  const cut = new SQL.Database(bytes.slice(0, Math.floor(bytes.length / 2)));
  expect(titleOf(() => readOldApp(drizzle(cut)))).toBe('The Old App’s Data Couldn’t Be Read');

  const holes = Uint8Array.from(bytes);
  holes.fill(0, bytes.length - 16384, bytes.length - 4096);
  expect(titleOf(() => readOldApp(drizzle(new SQL.Database(holes))))).toBe(
    'The Old App’s Data Couldn’t Be Read',
  );

  const partial = await oldApp();
  partial.run('drop table sync_control');
  expect(titleOf(() => readOldApp(partial.db))).toBe('The Old App’s Data Couldn’t Be Read');
});

describe('what only that phone has', () => {
  it('stars on USDA foods, and INDB’s foods and stars while they’re switched on', async () => {
    const old = await oldApp();
    old.reference('usda', 'usda-1', 'Bananas', true);
    old.reference('usda', 'usda-2', 'Milk');
    old.reference('indb', 'indb-1', 'Made-up curry', true);
    old.reference('indb', 'indb-2', 'Made-up flatbread');
    old.put('foods', sampleRow('foods', { is_favorite: 1 })); // syncs: not copied here
    old.indb(true);
    const on = readOldApp(old.db).phoneOnly;
    expect(on.stars).toEqual(['usda-1', 'indb-1']);
    expect(on.indbFoods.map((f) => [f.id, f.source])).toEqual([
      ['indb-1', 'indb'],
      ['indb-2', 'indb'],
    ]);

    old.indb(false);
    old.put('log_entries', sampleRow('log_entries', { food_id: 'indb-1' }));
    expect(readOldApp(old.db).phoneOnly).toEqual({
      indbOn: false,
      indbFoods: [],
      stars: ['usda-1'],
      indbLeftOut: 1,
    });
  });
});

describe('its reminders and Apple Health', () => {
  const read = async (meta: Record<string, string>) => {
    const old = await oldApp();
    for (const [key, value] of Object.entries(meta)) old.put('app_meta', { key, value });
    const { reminders, health } = readOldApp(old.db);
    return { reminders, health };
  };

  it('are read from its settings', async () => {
    expect(
      await read({
        reminder_daily_enabled: 'true',
        reminder_daily_time: '07:30',
        reminder_targets_enabled: 'true',
        health_enabled: 'true',
        health_ignored_imports: '["a","b"]',
      }),
    ).toEqual({
      reminders: { daily: true, time: '07:30', checkIn: true },
      health: { on: true, ignoredImports: ['a', 'b'] },
    });
  });

  const nothing = {
    reminders: { daily: false, time: '20:00', checkIn: false },
    health: { on: false, ignoredImports: [] },
  };
  it('are off when nobody chose', async () => expect(await read({})).toEqual(nothing));

  it.each(['', '8', '25:00', '7:5', 'soon'])('a time of “%s” is 8 PM', async (time) => {
    const { reminders } = await read({ reminder_daily_enabled: 'true', reminder_daily_time: time });
    expect(reminders).toEqual({ daily: true, time: '20:00', checkIn: false });
  });

  it.each(['', '{', '{"a":1}', 'null', '7'])('ignored weigh-ins saved as “%s” are none', async (raw) => {
    expect(await read({ health_ignored_imports: raw, health_enabled: 'maybe' })).toEqual(nothing);
  });

  it('only ids are taken', async () => {
    expect((await read({ health_ignored_imports: '["a",1,null]' })).health.ignoredImports).toEqual(['a']);
  });
});
