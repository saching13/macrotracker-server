import { type Macros, sumMacros } from '@macrotracker/shared';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { LogWhen } from '../data/actions';
import { useDeletedPicks } from '../data/hooks';
import { useActions } from '../data/provider';
import type { PickedItem } from '../data/types';
import { useSession } from '../session';

/*
 * The foods picked in Log Food and not logged yet. It lives above the routes,
 * so Amount, Barcode and Quick Add add to the same ones. Closing Log Food
 * clears it (after asking), and so does signing out. One whose food or recipe
 * is deleted, here or on another device, is dropped.
 */

export interface LogBasket {
  items: readonly PickedItem[];
  /** Their macros added up. */
  totals: Macros;
  /** True while they're being saved. */
  logging: boolean;
  /** Adds what `pickFood`, `pickNewFood`, `pickRecipe` or `pickQuick` made. */
  add: (item: PickedItem) => void;
  /** Puts another amount in an item's place. */
  replace: (key: string, item: PickedItem) => void;
  remove: (key: string) => void;
  clear: () => void;
  /**
   * Logs everything (and `extra`, a food being looked at) in one transaction,
   * then empties. If it fails nothing was logged and the items stay. A second
   * tap while it's saving does nothing and returns no ids.
   */
  log: (when?: LogWhen, extra?: readonly PickedItem[]) => Promise<string[]>;
}

const Ctx = createContext<LogBasket | null>(null);

export function LogBasketProvider({ children }: { children: ReactNode }) {
  const { logFoods } = useActions();
  const { signedIn, userId } = useSession();
  const [picked, setItems] = useState<readonly PickedItem[]>([]);
  const deleted = useDeletedPicks(picked);
  const items = useMemo(
    () => (deleted?.size ? picked.filter((i) => !deleted.has(i)) : picked),
    [picked, deleted],
  );
  const [logging, setLogging] = useState(false);
  const busy = useRef(false);

  useEffect(() => setItems([]), [signedIn, userId]);

  // For good, so it doesn't come back if the food does.
  useEffect(() => {
    if (deleted?.size) setItems((all) => all.filter((i) => !deleted.has(i)));
  }, [deleted]);

  const add = useCallback((item: PickedItem) => setItems((all) => [...all, item]), []);
  const replace = useCallback(
    (key: string, item: PickedItem) =>
      setItems((all) => all.map((i) => (i.key === key ? { ...item, key } : i))),
    [],
  );
  const remove = useCallback((key: string) => setItems((all) => all.filter((i) => i.key !== key)), []);
  const clear = useCallback(() => setItems([]), []);
  const log = useCallback(
    async (when?: LogWhen, extra: readonly PickedItem[] = []) => {
      if (busy.current) return [];
      busy.current = true;
      setLogging(true);
      try {
        const ids = await logFoods([...items, ...extra], when);
        // Only what was logged: something picked meanwhile stays.
        setItems((all) => all.filter((i) => !items.includes(i)));
        return ids;
      } finally {
        busy.current = false;
        setLogging(false);
      }
    },
    [items, logFoods],
  );

  const value = useMemo(
    () => ({ items, totals: sumMacros(items), logging, add, replace, remove, clear, log }),
    [items, logging, add, replace, remove, clear, log],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLogBasket(): LogBasket {
  const value = useContext(Ctx);
  if (!value) throw new Error('useLogBasket outside LogBasketProvider');
  return value;
}
