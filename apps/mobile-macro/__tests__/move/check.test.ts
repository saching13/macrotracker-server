import type { WireRow } from '@macrotracker/mobile-core/sync';
import { type SyncTable, syncKeyColumn } from '@macrotracker/shared';
import { checkAgainstAccount, checkSameAccount } from '../../src/move/check';
import { COMPARED_TABLES } from '../../src/move/compare';
import { readOldApp } from '../../src/move/old-app';
import { ACCOUNT } from '../../test/app';
import { localDate } from '../../src/time';
import { fullDate } from '../../src/ui/format';
import { testData } from '../../test/db';
import { type OldAppDb, SERVER_ID, oldApp } from '../../test/old-app';
import { sampleRow } from '../../test/rows';

/*
 * The old app's rows against this account's. The account is played by pulls:
 * each row arrives here at a server rev, and the old app has seen up to its
 * cursor.
 */

async function twoApps() {
  const old = await oldApp();
  old.connect();
  const { data, store } = await testData();
  let rev = 0;
  /** The account's version of a row, or its deletion, as this phone pulled it. */
  const account = (table: SyncTable, row: WireRow, deleted = false) => {
    rev++;
    return store.applyPull(
      [
        {
          table,
          id: String(row[syncKeyColumn(table)]),
          rev,
          changed_at: '2026-12-02T00:00:00.000Z',
          deleted,
          ...(deleted ? {} : { row }),
        } as never,
      ],
      rev,
    );
  };
  /** Both apps have it. */
  const both = async (table: SyncTable, over: WireRow = {}) => {
    const row = sampleRow(table, over);
    await account(table, row);
    old.synced(() => old.put(table, row));
    old.run('update sync_control set cursor = ?', [rev]);
    return row;
  };
  const check = () => checkAgainstAccount(readOldApp(old.db), data);
  const brief = () =>
    check().found.differences.map(
      (d) => `${d.kind} ${d.where} ${d.cause}${d.fields.length ? ` ${d.fields.join()}` : ''}`,
    );
  return { old, data, store, account, both, check, brief };
}

it('says everything matches when both apps synced the same rows, of every kind', async () => {
  const t = await twoApps();
  for (const table of COMPARED_TABLES) await t.both(table);
  // What only the new app knows, and Apple Health's own ids, are no differences.
  await t.account('foods', sampleRow('foods', { id: 'f-hidden', archived: 1 }));
  t.old.synced(() => t.old.put('foods', sampleRow('foods', { id: 'f-hidden' })));
  const entry = await t.both('log_entries');
  t.old.put('log_entries', { ...entry, health_uuid: 'h-1' });
  const { found, groups, advice } = t.check();
  expect(found.differences).toEqual([]);
  expect(groups).toEqual([]);
  expect(advice).toEqual([]);
  expect(found.counts).toMatchObject({ diary: 2, foods: 2, recipes: 1, goals: 1, weights: 1 });
});

it('foods and settings that never sync are left out', async () => {
  const t = await twoApps();
  t.old.reference('usda', 'usda-1', 'Bananas');
  t.old.reference('indb', 'indb-1', 'Made-up curry');
  t.old.indb(true);
  expect(t.brief()).toEqual([]);
});

describe('why something differs', () => {
  it('the old app still has to send it: new, edited and deleted there', async () => {
    const t = await twoApps();
    const edited = await t.both('weight_entries');
    const deleted = await t.both('log_entries');
    t.old.put('weight_entries', { ...edited, weight_kg: 71 });
    t.old.delete('log_entries', deleted.id);
    t.old.put('foods', sampleRow('foods', { name: 'New Bread' }));
    expect(t.brief().sort()).toEqual([
      'diary here waiting',
      'foods old waiting',
      'weights both waiting weight_kg',
    ]);
  });

  it('the account changed since the old app last synced: new, edited and deleted', async () => {
    const t = await twoApps();
    const edited = await t.both('goals');
    const deleted = await t.both('log_entries');
    await t.account('goals', { ...edited, status: 'completed' });
    await t.account('log_entries', deleted, true);
    await t.account('weight_entries', sampleRow('weight_entries'));
    expect(t.brief().sort()).toEqual(['diary old behind', 'goals both behind status', 'weights here behind']);
  });

  it('neither: the server refused it, or it went missing', async () => {
    const t = await twoApps();
    await t.both('goals');
    t.old.put('log_entries', sampleRow('log_entries'));
    t.old.run('delete from sync_outbox');
    t.old.run('update sync_control set rejected = 1');
    expect(t.brief()).toEqual(['diary old unknown']);
    const { advice } = t.check();
    expect(advice.join(' ')).toMatch(/refused 1 change/);
    expect(advice.join(' ')).toMatch(/Disconnect this phone/);
  });

  it('its first upload isn’t finished: its rows are on their way', async () => {
    const t = await twoApps();
    t.old.put('log_entries', sampleRow('log_entries'));
    t.old.run('delete from sync_outbox');
    t.old.run("update sync_control set phase = 'bootstrap'");
    expect(t.brief()).toEqual(['diary old waiting']);
  });

  it('disconnected since: nothing can be told, and connecting again is what helps', async () => {
    const t = await twoApps();
    const entry = await t.both('log_entries');
    // As the old app's disconnect() leaves it.
    t.old.run("update sync_control set phase = 'off', recording = 0, cursor = 0");
    t.old.put('log_entries', { ...entry, kcal: 1 });
    expect(t.brief()).toEqual(['diary both unknown kcal']);
    const { advice } = t.check();
    expect(advice).toHaveLength(1);
    expect(advice[0]).toMatch(/Connect to a server.*Combine/);
  });
});

describe('a food’s servings and a recipe’s ingredients', () => {
  it('are part of it, compared by what they say and not by their ids', async () => {
    const t = await twoApps();
    const food = await t.both('foods', { id: 'f1' });
    await t.account('food_servings', sampleRow('food_servings', { id: 's1', food_id: 'f1' }));
    t.old.synced(() => t.old.put('food_servings', sampleRow('food_servings', { id: 's2', food_id: 'f1' })));
    expect(food.id).toBe('f1');
    expect(t.brief()).toEqual([]);
    t.old.put('food_servings', sampleRow('food_servings', { id: 's2', food_id: 'f1', base_amount: 90 }));
    expect(t.brief()).toEqual(['foods both waiting parts']);
  });

  it('one taken out of a recipe there is waiting too', async () => {
    const t = await twoApps();
    await t.both('recipes', { id: 'r1' });
    await t.both('recipe_items', { id: 'i1', recipe_id: 'r1' });
    t.old.delete('recipe_items', 'i1');
    expect(t.brief()).toEqual(['recipes both waiting parts']);
    expect(t.check().groups[0]!.rows[0]!.examples).toEqual(['Porridge: other ingredients']);
  });

  it('a whole recipe that’s only in one is one difference', async () => {
    const t = await twoApps();
    t.old.put('recipes', sampleRow('recipes', { id: 'r1' }));
    t.old.put('recipe_items', sampleRow('recipe_items', { recipe_id: 'r1' }));
    expect(t.brief()).toEqual(['recipes old waiting']);
  });
});

describe('in words', () => {
  it('counts each kind, gives the newest as examples and says what waits', async () => {
    const t = await twoApps();
    await t.both('foods', { id: 'f1', name: 'Oats' });
    for (let d = 1; d <= 5; d++) {
      t.old.put('log_entries', sampleRow('log_entries', { local_date: `2026-12-0${d}` }));
    }
    t.old.put('weight_entries', sampleRow('weight_entries'));
    const { groups } = t.check();
    expect(groups.map((g) => g.title)).toEqual(['Only in the Old App']);
    expect(groups[0]!.rows.map((r) => r.title)).toEqual(['5 diary entries', '1 weight']);
    const [first, , , more] = groups[0]!.rows[0]!.examples;
    expect(first).toMatch(/^Oats, Dec 5, 2026 at 8:30\sAM$/);
    expect(more).toBe('and 2 more');
    expect(groups[0]!.rows[1]!.examples).toEqual(['70.4 kg, Dec 1, 2026']);
    expect(groups[0]!.footer).toBe('All 6 are still waiting to sync in the old app.');
  });

  // Says something only in a time zone other than UTC: run it with TZ=America/Los_Angeles too.
  it.each(['2026-12-25T03:10:00.000Z', '2026-12-24T20:50:00.000Z'])(
    'a program begins on the phone’s day, not UTC’s: %s',
    async (at) => {
      const t = await twoApps();
      t.old.put('programs', sampleRow('programs', { started_at: at }));
      const [example] = t.check().groups[0]!.rows[0]!.examples;
      expect(example).toContain(`started ${fullDate(localDate(new Date(at)))}`);
    },
  );

  it('names what changed, in the account’s units', async () => {
    const t = await twoApps();
    await t.both('user_profile', { unit_mass: 'lb' });
    t.old.reference('indb', 'indb-1', 'Made-up curry');
    const entry = await t.both('log_entries', { food_id: 'indb-1' });
    const weight = await t.both('weight_entries', { weight_kg: 70 });
    const quick = await t.both('log_entries', { food_id: null, serving_label: null, serving_amount: null });
    t.old.put('log_entries', { ...entry, kcal: 380 });
    t.old.put('log_entries', { ...quick, logged_time: '09:05' });
    t.old.put('weight_entries', { ...weight, weight_kg: 71 });
    const { rows } = t.check().groups[0]!;
    const text = rows.flatMap((r) => r.examples).join('\n');
    expect(text).toMatch(/Made-up curry, .*: calories 380 kcal in the old app, 304 kcal here/);
    expect(text).toMatch(/Quick Add, .*: time 9:05\sAM in the old app, 8:30\sAM here/);
    expect(text).toMatch(/weight 156\.5 lb in the old app, 154\.3 lb here/);
  });
});

it('writes nothing here', async () => {
  const t = await twoApps();
  t.old.put('log_entries', sampleRow('log_entries'));
  await t.account('foods', sampleRow('foods'));
  t.check();
  expect(await t.store.rows('log_entries')).toEqual([]);
  expect(await t.store.pendingCount()).toBe(0);
});

describe('whose data it is', () => {
  const me = { userId: ACCOUNT, email: 'me@example.com', serverUrl: 'http://100.64.0.7:8080' };
  const ask = async (old: OldAppDb, meta: object = { accountId: ACCOUNT, serverId: SERVER_ID }) => {
    const { store } = await testData();
    await store.setMeta(meta);
    return checkSameAccount(readOldApp(old.db), me, store);
  };

  it('this account’s, on this server at any address', async () => {
    const old = await oldApp();
    old.connect({ server_url: 'https://home.example' });
    await expect(ask(old)).resolves.toBeUndefined();
  });

  it.each([
    [{ account_id: 'someone', email: 'them@example.com' }, /them@example\.com/],
    // Disconnected, but the data is still that account's.
    [{ account_id: 'someone', email: 'them@example.com', phase: 'off' }, /Nothing was compared/],
    [{ server_id: 'another', server_url: 'https://old.example' }, /https:\/\/old\.example/],
    [{ account_id: null, server_id: null, phase: 'off' }, /Connect to a server/],
    [{ phase: 'replace' }, /hasn’t finished downloading/],
  ])('%o stops with the reason', async (control, message) => {
    const old = await oldApp();
    old.connect(control);
    await expect(ask(old)).rejects.toThrow(message);
  });

  it('before the first sync here, only the account can be told', async () => {
    const old = await oldApp();
    old.connect({ server_id: 'another' });
    await expect(ask(old, {})).resolves.toBeUndefined();
  });
});
