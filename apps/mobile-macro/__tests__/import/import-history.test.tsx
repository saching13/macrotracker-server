import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type LocalWrite, SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, type SyncTable } from '@macrotracker/shared';
import { strToU8 } from 'fflate';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { AccessibilityInfo, Dimensions } from 'react-native';
import { planRows, planView } from '../../src/data/plan';
import { log_entries, weight_entries } from '../../src/db/schema';
import { FileError } from '../../src/files/pick';
import type * as Pick from '../../src/files/pick';
import { WHICH_FILE } from '../../src/import/read-export';
import { expenditureText } from '../../src/strategy/words';
import { macroDomain } from '../../src/sync/domain';
import { energyIn } from '../../src/ui/energy';
import { ACCOUNT } from '../../test/app';
import { doubleTap } from '../../test/kit';
import { startNetwork } from '../../test/network';
import { dataOver, intakeRow, type PlanSeed, seedPlan, weightRow } from '../../test/plan-rows';

/*
 * Settings › Import History in the whole app, over a database in memory and a
 * server that answers. It's Thursday, December 24, 2026 where the phone is.
 * The files are made up (fixtures/switch).
 */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../test/kit').kit);
const mockPick = jest.fn<ReturnType<typeof Pick.pickFile>, Parameters<typeof Pick.pickFile>>();
jest.mock('../../src/files/pick', () => ({
  ...jest.requireActual<typeof Pick>('../../src/files/pick'),
  pickFile: (o: { maxBytes: number }) => mockPick(o),
}));

const TODAY = '2026-12-24';
const fixture = (name: string) => ({
  name,
  bytes: new Uint8Array(readFileSync(join(__dirname, '../../../../fixtures/switch', name))),
});
const csv = (text: string) => ({ name: 'export.csv', bytes: strToU8(text) });

let n: Awaited<ReturnType<typeof startNetwork>>;
let store: SqliteStore<SyncTable>;
let say: jest.SpyInstance;
const window = Dimensions.get('window');
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 24, 16, 20) });
  mockPick.mockReset().mockResolvedValue(null);
  n = await startNetwork();
  store = new SqliteStore(n.db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
});
afterEach(() => {
  jest.restoreAllMocks();
  Dimensions.set({ window });
});

const data = () => dataOver(n.db as SyncDb, store, { accountId: ACCOUNT });
const seed = (s: PlanSeed = {}) => seedPlan(data(), s);
const entries = () => n.db.select().from(log_entries).orderBy(log_entries.local_date).all();
const weights = () => n.db.select().from(weight_entries).orderBy(weight_entries.local_date).all();
const imported = () => entries().filter((e) => e.serving_label?.startsWith('Imported from'));

const wait = (ms = 200) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async () => {
  await renderRouter('./app', { initialUrl: '/import-history' });
  await wait();
};
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
const choose = async (file: { name: string; bytes: Uint8Array }) => {
  mockPick.mockResolvedValueOnce(file);
  await press(screen.queryByRole('button', { name: 'Choose File' }) ? 'Choose File' : 'Choose Another File');
};
const shows = (text: string | RegExp) => screen.queryAllByText(text).length > 0;
const has = (label: string | RegExp) => screen.queryAllByLabelText(label).length > 0;
const canImport = () => screen.queryByRole('button', { name: 'Import' }) !== null;

it('says where the file comes from in both apps', async () => {
  await seed();
  await open();
  expect(has('MacroFactor, More › Data Management › Export › Granular (.xlsx)')).toBe(true);
  expect(has('MyFitnessPal, Settings › Export Data (.zip)')).toBe(true);
  expect(canImport()).toBe(false);
  await press('Choose File');
  expect(mockPick).toHaveBeenCalledWith({ maxBytes: 30_000_000 });
});

it('shows what would be added, adds it, and gives the new expenditure', async () => {
  await seed();
  await open();
  await choose(fixture('macrofactor-kg.xlsx'));
  expect(shows('From MacroFactor')).toBe(true);
  expect(has('Dates: Jan 1, 2026 – Jan 8, 2026')).toBe(true);
  expect(has('Logged Days: 7')).toBe(true);
  expect(has('Weigh-Ins: 2')).toBe(true);
  expect(has('Latest Weight: 79.8 kg')).toBe(true);
  expect(shows('The File’s Weights Are In')).toBe(false); // it says so itself
  expect(say).toHaveBeenLastCalledWith('Found 7 logged days and 2 weigh-ins to add.');
  expect(imported()).toEqual([]); // nothing yet

  await press('Import');
  expect(imported().map((e) => [e.local_date, e.kcal])).toHaveLength(7);
  expect(imported()[0]).toMatchObject({ serving_label: 'Imported from MacroFactor', logged_time: '12:00' });
  expect(weights().filter((w) => w.source === 'import')).toHaveLength(2);
  expect(shows('Imported')).toBe(true);
  expect(has('Logged Days: 7')).toBe(true);
  const { estimate } = planView(data(), TODAY).replay!;
  expect(
    has(new RegExp(`^Expenditure: ${expenditureText(estimate, energyIn('kcal')).replace(/[.]/g, '\\.')}`)),
  ).toBe(true);
  expect(say).toHaveBeenCalledWith('Imported 7 logged days and 2 weigh-ins.');
  expect(canImport()).toBe(false);
  expect(screen.getByRole('button', { name: 'Choose Another File' })).toBeTruthy();
});

describe('after importing', () => {
  const run = async (s: PlanSeed) => {
    await seed(s);
    await open();
    await choose(fixture('macrofactor-kg.xlsx'));
    await press('Import');
  };

  it('offers a check-in that’s due', async () => {
    await run({}); // the targets are a week old
    await press('Check In');
    expect(screen).toHavePathname('/check-in');
  });

  it('offers an early one', async () => {
    // Mondays; the last was on December 21, so make the day Saturday.
    await seed({ targets: '2026-12-20' });
    await store.write([{ table: 'app_meta', op: 'upsert', row: { key: 'targets_update_dow', value: '5' } }], {
      accountId: ACCOUNT,
    });
    await open();
    await choose(fixture('macrofactor-kg.xlsx'));
    await press('Import');
    expect(screen.getByRole('button', { name: 'Check In Early' })).toBeTruthy();
  });

  it('says when the next one is otherwise', async () => {
    await run({ targets: '2026-12-21' });
    expect(screen.queryByRole('button', { name: /^Check In/ })).toBeNull();
    expect(shows(/Your next check-in, Monday, in 4 days, uses it for your targets\./)).toBe(true);
  });

  it('without a plan says what’s missing', async () => {
    await run({ profile: null, goal: null, program: null, targets: null, weights: null, intakes: null });
    expect(has(/^Expenditure/)).toBe(false);
    expect(shows('Set up your plan to get an expenditure and targets from it.')).toBe(true);
    expect(imported()).toHaveLength(7);
  });
});

it('the same file again: nothing new, and no Import button', async () => {
  await seed();
  await open();
  await choose(fixture('macrofactor-kg.xlsx'));
  await press('Import');
  const before = [entries(), weights()];
  await choose(fixture('macrofactor-kg.xlsx'));
  expect(shows('Nothing New to Import')).toBe(true);
  expect(shows('7 logged days and 2 weigh-ins are already here, and stay as they are.')).toBe(true);
  expect(canImport()).toBe(false);
  expect([entries(), weights()]).toEqual(before);
});

it('says how many are skipped and left out, and why', async () => {
  await seed();
  await open();
  await choose(
    csv(`Date,Calories\n${TODAY},900\n2026-12-23,2000\n2025-05-01,2000\n2026-02-30,2000\n2027-01-01,2000\n`),
  );
  expect(has('Dates: May 1, 2025')).toBe(true);
  expect(has('Logged Days: 1')).toBe(true);
  expect(shows(/2 logged days are already here, and stay as they are\./)).toBe(true);
  expect(
    shows(/2 others can’t be added: the date doesn’t exist or is after today, or a number can’t be read\./),
  ).toBe(true);
});

describe('a file without a unit', () => {
  const kg = (i = -1) =>
    weights()
      .filter((w) => w.source === 'import')
      .at(i)!.weight_kg;

  it('starts with the person’s own', async () => {
    await seed({ profile: { unit_mass: 'lb' } });
    await open();
    await choose(fixture('myfitnesspal.zip'));
    expect(shows('The File’s Weights Are In')).toBe(true);
    expect(screen.getByRole('tab', { name: 'lb' })).toBeSelected();
    expect(has('Latest Weight: 175.6 lb')).toBe(true);
    await press('Import');
    expect(kg()).toBeCloseTo(79.63, 2);
    expect(imported()[0]!.serving_label).toBe('Imported from MyFitnessPal');
  });

  it('or the one chosen', async () => {
    await seed();
    await open();
    await choose(fixture('myfitnesspal.zip'));
    expect(has('Latest Weight: 175.6 kg')).toBe(true);
    await fireEvent.press(screen.getByRole('tab', { name: 'lb' }));
    await wait();
    expect(has('Latest Weight: 79.6 kg')).toBe(true);
    await press('Import');
    expect(kg()).toBeCloseTo(79.63, 2);
  });

  it('doesn’t ask when there are no weigh-ins to add', async () => {
    await seed();
    await open();
    await choose(fixture('myfitnesspal-nutrition.csv'));
    expect(shows('The File’s Weights Are In')).toBe(false);
    expect(has(/^Latest Weight/)).toBe(false);
  });
});

describe('partly logged days', () => {
  it('count unless they’re left out', async () => {
    await seed();
    await open();
    await choose(fixture('macrofactor-kg.xlsx'));
    const day = screen.getByLabelText('Leave Out Tue, Jan 6');
    expect(day.props.value).toBe(false);
    expect(shows('300 kcal logged')).toBe(true);
    await fireEvent(day, 'valueChange', true);
    expect(screen.getByLabelText('Leave Out Tue, Jan 6').props.value).toBe(true);
    await press('Import');
    expect([...planRows(data()).partialDays]).toEqual(['2026-01-06']);
    expect(imported().some((e) => e.local_date === '2026-01-06')).toBe(true);
  });

  it('three years of them: the newest first, the rest when asked for', async () => {
    await seed();
    await open();
    const days = Array.from({ length: 1096 }, (_, i) => addDays('2023-01-01', i));
    await choose(csv(`Date,Calories\n${days.map((d, i) => `${d},${i % 10 === 9 ? 300 : 2000}`).join('\n')}`));
    const switches = () => screen.getAllByLabelText(/^Leave Out /);
    expect(switches()).toHaveLength(20);
    expect(switches()[0]!.props.accessibilityLabel).toBe('Leave Out Thu, Dec 25, 2025');
    await press('Show 89 More');
    expect(switches()).toHaveLength(109);
    await press('Import');
    expect(imported()).toHaveLength(1096);
  });
});

/** Pushed from another phone. */
function otherPhone(rows: LocalWrite<SyncTable>[]): void {
  const now = new Date().toISOString();
  n.mine.push({
    schema_version: 11,
    client_now: now,
    changes: rows.map((w) => {
      if (w.op !== 'upsert') throw new Error('only rows');
      const { table, row } = w;
      const id = String((row as { id: string }).id);
      return { change_id: crypto.randomUUID(), table, id, op: 'insert' as const, changed_at: now, row };
    }),
  });
}

it('follows what syncs in while it’s open', async () => {
  await seed();
  await open();
  await wait(5000);
  await choose(fixture('macrofactor-kg.xlsx'));
  await fireEvent(screen.getByLabelText('Leave Out Tue, Jan 6'), 'valueChange', true);
  otherPhone([
    {
      table: 'log_entries',
      op: 'upsert',
      row: { ...intakeRow('2026-01-06', 1900), id: crypto.randomUUID() },
    },
    {
      table: 'weight_entries',
      op: 'upsert',
      row: { ...weightRow('2026-01-03', 80), id: crypto.randomUUID() },
    },
  ]);
  await act(async () => router.navigate('/check-in')); // which syncs
  await wait(5000);
  await act(async () => router.back());
  await wait(1000);
  expect(has('Logged Days: 6')).toBe(true);
  expect(has('Weigh-Ins: 1')).toBe(true);
  expect(shows('1 logged day and 1 weigh-in are already here, and stay as they are.')).toBe(true);
  expect(has(/^Leave Out/)).toBe(false);
  await press('Import');
  expect(imported()).toHaveLength(6);
  expect([...planRows(data()).partialDays]).toEqual([]);
});

describe('while it’s working', () => {
  it('shows it before it reads and before it adds', async () => {
    await seed();
    await open();
    mockPick.mockResolvedValueOnce(fixture('macrofactor-kg.xlsx'));
    await fireEvent.press(screen.getByRole('button', { name: 'Choose File' }));
    await wait(1);
    expect(has('Reading the file…')).toBe(true);
    await wait();
    await fireEvent.press(screen.getByRole('button', { name: 'Import' }));
    await wait(1);
    expect(has('Adding your history…')).toBe(true);
    expect(imported()).toEqual([]);
    await wait();
    expect(has('Adding your history…')).toBe(false);
    expect(imported()).toHaveLength(7);
  });

  it('a double tap does it once', async () => {
    await seed();
    await open();
    mockPick.mockResolvedValue(fixture('macrofactor-kg.xlsx'));
    await act(async () => doubleTap(screen.getByRole('button', { name: 'Choose File' })));
    await wait();
    expect(mockPick).toHaveBeenCalledTimes(1);
    await act(async () => doubleTap(screen.getByRole('button', { name: 'Import' })));
    await wait();
    expect(imported()).toHaveLength(7);
    expect(has('Logged Days: 7')).toBe(true); // not the second one's 0
  });
});

describe('when it can’t', () => {
  it('canceled: everything stays as it was', async () => {
    await seed();
    await open();
    await press('Choose File');
    expect(has(/^MacroFactor, /)).toBe(true);
    await choose(fixture('macrofactor-kg.xlsx'));
    await press('Choose Another File');
    expect(has('Logged Days: 7')).toBe(true);
    expect(canImport()).toBe(true);
  });

  it('the wrong file: which to export, and the one before is gone', async () => {
    await seed();
    await open();
    await choose(fixture('macrofactor-kg.xlsx'));
    await choose(csv('Name,Phone\nA,1\n'));
    const problem = `This doesn’t look like a MyFitnessPal export (no Nutrition-Summary or Measurement-Summary file). ${WHICH_FILE}`;
    expect(screen.getByRole('alert')).toHaveTextContent(problem);
    expect(say).toHaveBeenLastCalledWith(problem);
    expect(canImport()).toBe(false);
    expect(has(/^MacroFactor, /)).toBe(true);
    await choose(fixture('macrofactor-kg.xlsx'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('one that’s too large', async () => {
    await seed();
    await open();
    mockPick.mockRejectedValueOnce(new FileError('This file is too large. The limit is 30 MB.'));
    await press('Choose File');
    expect(screen.getByRole('alert')).toHaveTextContent('This file is too large. The limit is 30 MB.');
  });

  it('couldn’t be saved: says why, and what was chosen is still there', async () => {
    await seed();
    await open();
    const days = Array.from({ length: 1096 }, (_, i) => addDays('2023-01-01', i));
    await choose(csv(`Date,Calories\n${days.map((d) => `${d},2000`).join('\n')}\n2022-12-31,300`));
    await fireEvent(screen.getByLabelText('Leave Out Sat, Dec 31, 2022'), 'valueChange', true);
    jest.spyOn(SqliteStore.prototype, 'write').mockRejectedValueOnce(new Error('The phone is out of space.'));
    await press('Import');
    expect(screen.getByRole('alert')).toHaveTextContent('The phone is out of space.');
    expect(say).toHaveBeenLastCalledWith('The phone is out of space.');
    expect(screen.getByLabelText('Leave Out Sat, Dec 31, 2022').props.value).toBe(true);
    await press('Import');
    expect(imported()).toHaveLength(1097);
  });
});

it('waits for the first full sync, and works offline after it', async () => {
  n.net.at.clear();
  await seed({ synced: false });
  await open();
  await wait(5000);
  expect(shows('You can import once your whole account is on this phone.')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Choose File' })).toBeNull();
});

it('works offline', async () => {
  n.net.at.clear();
  await seed();
  await open();
  await choose(fixture('macrofactor-kg.xlsx'));
  await press('Import');
  expect(imported()).toHaveLength(7);
});

it('puts values under their titles at large text', async () => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
  await seed();
  await open();
  await choose(fixture('macrofactor-kg.xlsx'));
  expect(screen.getByTestId('import-dates-content')).toHaveStyle({ flexDirection: 'column' });
});
