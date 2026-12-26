import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useDataState, useMacroData } from '../data/provider';
import { useSession } from '../session';
import { useToday } from '../ui/today';
import { hasWidget, showOnWidget } from './device';
import { WIDGET_TABLES, widgetSnapshot } from './snapshot';

const none = () => () => undefined;

/** Keeps the Home Screen's widget at what the Diary says, and clears it when the account goes. */
function Keeper(): null {
  const { ready, signedIn } = useSession();
  const state = useDataState();
  const data = useMacroData();
  const today = useToday();
  const getVersion = useCallback(() => data?.version(WIDGET_TABLES) ?? 0, [data]);
  const version = useSyncExternalStore(data?.subscribe ?? none, getVersion);
  const last = useRef<string | null>(null);

  useEffect(() => {
    const gone = ready && (!signedIn || state === 'other-account');
    // Not open yet: what the widget has is still this account's.
    if (!gone && (!ready || !data)) return;
    try {
      const snapshot = gone || !data ? null : widgetSnapshot(data, today);
      const text = JSON.stringify(snapshot);
      if (text === last.current) return;
      last.current = text;
      showOnWidget(snapshot).catch((e: unknown) => {
        // The next change or start tries again.
        last.current = null;
        warn(e);
      });
    } catch (e) {
      warn(e);
    }
  }, [ready, signedIn, state, data, version, today]);
  return null;
}

const warn = (e: unknown) => console.warn('widget:', e instanceof Error ? e.message : e);

/** Mounted for as long as the app runs. Nothing on iOS. */
export const WidgetKeeper: () => null = hasWidget ? Keeper : () => null;
