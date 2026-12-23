import { OFF_MIN_SEARCH_LENGTH, type Nutrients, type OffFailure } from '@macrotracker/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FoodInput } from '../data/types';
import { useFoodRegions } from '../settings/food-regions';
import { offClient, OffError, type OffLookup } from './client';
import { offFoodInput } from './food';

/** Typing has stopped: a search isn't sent for every letter, since only ten a minute are allowed. */
const PAUSE_MS = 700;

export type OffSearch =
  | { state: 'none' } // too short to search for
  | { state: 'searching' }
  | { state: 'done'; foods: readonly FoodInput[] }
  | { state: 'failed'; why: OffFailure };

type Settled = Extract<OffSearch, { state: 'done' | 'failed' }>;

/**
 * Products matching `q`, live as it changes. A search that's no longer the one
 * on screen is dropped, and an answer only ever shows under its own search.
 */
export function useOffSearch(q: string): { search: OffSearch; retry: () => void } {
  const regions = useFoodRegions();
  const text = q.trim().replace(/\s+/g, ' ');
  const key = `${regions?.join()}:${text.toLowerCase()}`;
  const wanted = text.length >= OFF_MIN_SEARCH_LENGTH;
  // Going back to a search from a moment ago doesn't ask again.
  const [settled, setSettled] = useState<ReadonlyMap<string, Settled>>(new Map());
  const [tries, setTries] = useState(0);
  const now = settled.get(key);
  const done = now?.state === 'done';
  const eager = useRef(false);

  useEffect(() => {
    // No regions: the database isn't open yet.
    if (!wanted || done || !regions) return;
    // A failure from before isn't this try's answer.
    setSettled((all) => (all.has(key) ? new Map([...all].filter(([k]) => k !== key)) : all));
    const stop = new AbortController();
    const settle = (s: Settled) => {
      if (!stop.signal.aborted) setSettled((all) => new Map(all).set(key, s));
    };
    const timer = setTimeout(
      () => {
        offClient.search(text, regions, stop.signal).then(
          (products) => settle({ state: 'done', foods: products.map(offFoodInput) }),
          (e: unknown) => settle({ state: 'failed', why: e instanceof OffError ? e.why : 'unavailable' }),
        );
      },
      eager.current ? 0 : PAUSE_MS,
    );
    eager.current = false;
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
    // `key` stands for `text` and `regions`.
  }, [key, wanted, done, tries]);

  const retry = useCallback(() => {
    eager.current = true;
    setTries((n) => n + 1);
  }, []);

  return { search: !wanted ? { state: 'none' } : (now ?? { state: 'searching' }), retry };
}

/**
 * A product's minerals and vitamins, which searching doesn't give. Null until
 * they're here, and for good if they can't be had: the food is fine without.
 */
export function useOffNutrients(food: FoodInput | null): Nutrients | null {
  const [found, setFound] = useState<{ code: string; nutrients: Nutrients } | null>(null);
  const known = food?.nutrients !== undefined && Object.keys(food.nutrients).length > 0;
  const code = known ? null : (food?.barcode ?? null);
  useEffect(() => {
    if (code === null) return;
    const stop = new AbortController();
    offClient.product(code, stop.signal).then(
      (r) => {
        if (!stop.signal.aborted && r.status === 'found') setFound({ code, nutrients: r.product.nutrients });
      },
      () => undefined,
    );
    return () => stop.abort();
  }, [code]);
  return found !== null && found.code === code ? found.nutrients : null;
}

export type OffLookupState = { state: 'looking' } | { state: 'failed'; why: OffFailure } | OffLookup;

/** Looks a barcode up; null asks nothing. */
export function useOffLookup(code: string | null): { lookup: OffLookupState | null; retry: () => void } {
  const [answer, setAnswer] = useState<{ code: string; lookup: OffLookupState } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setAnswer(null);
    if (code === null) return;
    const stop = new AbortController();
    const settle = (lookup: OffLookupState) => {
      if (!stop.signal.aborted) setAnswer({ code, lookup });
    };
    offClient
      .product(code, stop.signal)
      .then(settle, (e: unknown) =>
        settle({ state: 'failed', why: e instanceof OffError ? e.why : 'unavailable' }),
      );
    return () => stop.abort();
  }, [code, tries]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  if (code === null) return { lookup: null, retry };
  return { lookup: answer?.code === code ? answer.lookup : { state: 'looking' }, retry };
}
