import { createOffClient, OffError } from '../../src/off/client';
import { offFoodInput } from '../../src/off/food';

/* The Open Food Facts client over a fake network: nothing here leaves the machine. */

const nutriments = { 'energy-kcal_100g': 60, proteins_100g: 4.80000019, carbohydrates_100g: 5, fat_100g: 3 };
const hit = (code: string, name = `Food ${code}`) => ({ code, product_name: name, nutriments });
type Answer = { status?: number; body?: unknown } | 'offline' | 'silent';

/** Answers each request by its address, in order; the last answer for an address stays. */
function network(answers: Record<string, Answer[]>) {
  const asked: string[] = [];
  const signals: AbortSignal[] = [];
  const fetch = jest.fn((url: string, init?: RequestInit): Promise<Response> => {
    asked.push(url);
    if (init?.signal) signals.push(init.signal);
    const key = Object.keys(answers).find((k) => url.includes(k));
    if (!key) throw new Error(`unexpected request ${url}`);
    const list = answers[key]!;
    const a = list.length > 1 ? list.shift()! : list[0]!;
    if (a === 'offline') return Promise.reject(new TypeError('Network request failed'));
    if (a === 'silent') return new Promise(() => undefined);
    const { status = 200, body } = a;
    return Promise.resolve({
      status,
      json: () => (body === undefined ? Promise.reject(new SyntaxError('no JSON')) : Promise.resolve(body)),
    } as Response);
  });
  const hosts = () => asked.map((u) => new URL(u).host);
  return { client: createOffClient({ fetch, now: () => Date.now() }), fetch, hosts, signals };
}
const FAST = 'search.openfoodfacts.org';
const why = (p: Promise<unknown>) =>
  p.then(
    () => 'answered',
    (e: unknown) => (e instanceof OffError ? e.why : String(e)),
  );
const names = (l: { food: { name: string } }[]) => l.map((p) => p.food.name);

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

describe('searching', () => {
  it('asks once, naming only the app', async () => {
    const n = network({ [FAST]: [{ body: { hits: [hit('1')] } }] });
    expect(names(await n.client.search('oats', ['us']))).toEqual(['Food 1']);
    expect(n.fetch).toHaveBeenCalledTimes(1);
    expect(n.fetch.mock.calls[0]![1]!.headers).toEqual({ 'User-Agent': 'MacroTracker/1.0' });
  });

  it('asks the countries’ own sites when the search fails, and takes turns between them', async () => {
    const n = network({
      [FAST]: [{ status: 503 }],
      'us.open': [{ body: { products: [hit('1'), hit('2')] } }],
      'in.open': [{ body: { products: [hit('3')] } }],
    });
    expect(names(await n.client.search('oats', ['us', 'in']))).toEqual(['Food 1', 'Food 3', 'Food 2']);
  });

  it('a country’s site that fails is tried once more, and doesn’t sink the others', async () => {
    const n = network({
      [FAST]: [{ status: 500 }],
      'us.open': [{ status: 503 }],
      'in.open': [{ status: 503 }, { body: { products: [hit('3')] } }],
    });
    const found = n.client.search('oats', ['us', 'in']);
    await jest.advanceTimersByTimeAsync(1_200);
    expect(names(await found)).toEqual(['Food 3']);
    expect(n.hosts().filter((h) => h.startsWith('us.'))).toHaveLength(2);
  });

  it('is slow when nothing answers in time, and the request is dropped', async () => {
    const n = network({ [FAST]: ['silent'], 'world.open': ['silent'] });
    const answer = why(n.client.search('oats', []));
    await jest.advanceTimersByTimeAsync(9_999);
    expect(n.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(n.fetch).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(15_000 + 1_200 + 15_000);
    expect(await answer).toBe('slow');
    expect(n.signals.every((s) => s.aborted)).toBe(true);
  });

  it('is offline only when nothing answered at all', async () => {
    expect(await why(network({ openfoodfacts: ['offline'] }).client.search('oats', []))).toBe('offline');
    const broken = network({ [FAST]: [{ status: 503 }], 'world.open': ['offline'] });
    expect(await why(broken.client.search('oats', []))).toBe('unavailable');
  });

  it('is busy when Open Food Facts says so, without asking elsewhere', async () => {
    const n = network({ [FAST]: [{ status: 429 }] });
    expect(await why(n.client.search('oats', []))).toBe('busy');
    expect(n.fetch).toHaveBeenCalledTimes(1);
  });

  it('is unavailable when the answer isn’t one', async () => {
    const n = network({ [FAST]: [{ body: { oops: 1 } }], 'world.open': [{}] });
    expect(await why(n.client.search('oats', []))).toBe('unavailable');
  });

  it('sends ten a minute at most', async () => {
    const n = network({ [FAST]: [{ body: { hits: [] } }] });
    for (let i = 0; i < 10; i++) await n.client.search(`oats ${i}`, []);
    expect(await why(n.client.search('one more', []))).toBe('busy');
    expect(n.fetch).toHaveBeenCalledTimes(10);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(await why(n.client.search('one more', []))).toBe('answered');
  });

  it('stops at once when it’s canceled, even while waiting to try again', async () => {
    const n = network({ [FAST]: [{ status: 503 }], 'world.open': [{ status: 503 }] });
    const stop = new AbortController();
    const answer = why(n.client.search('oats', [], stop.signal));
    await jest.advanceTimersByTimeAsync(100);
    stop.abort();
    expect(await answer).toContain('AbortError');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(n.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('a barcode', () => {
  const API = '/api/v3/product/';
  const ask = (...a: Answer[]) => network({ [API]: a }).client.product('4006381333931');

  it('finds the product', async () => {
    const r = await ask({ body: { product: hit('x', 'Oats') } });
    expect(r).toMatchObject({
      status: 'found',
      product: { food: { name: 'Oats', barcode: '4006381333931' } },
    });
  });

  it('isn’t found, with a 404 that has an answer or none', async () => {
    expect(await ask({ status: 404, body: { status: 'failure' } })).toEqual({ status: 'not_found' });
    expect(await ask({ status: 404 })).toEqual({ status: 'not_found' });
  });

  it('says what an incomplete label is missing, and gives the rest', async () => {
    const r = await ask({ body: { product: { product_name: 'Bar', nutriments: { proteins_100g: 9 } } } });
    expect(r).toMatchObject({
      status: 'incomplete',
      missing: ['calories', 'carbs', 'fat'],
      found: { name: 'Bar', protein_g: 9 },
    });
  });

  it('says why it got no answer', async () => {
    expect(await why(ask('offline'))).toBe('offline');
    expect(await why(ask({ status: 429 }))).toBe('busy');
    expect(await why(ask({ status: 500 }))).toBe('unavailable');
    expect(await why(ask({}))).toBe('unavailable');
    const slow = why(ask('silent'));
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await slow).toBe('slow');
  });
});

it('a product to save has round numbers, and keeps what isn’t known unknown', async () => {
  const n = network({ [FAST]: [{ body: { hits: [hit('1')] } }] });
  const [product] = await n.client.search('oats', []);
  expect(offFoodInput(product!)).toMatchObject({
    source: 'off',
    barcode: '1',
    protein_g: 4.8,
    fiber_g: null,
    nutrients: {},
  });
});
