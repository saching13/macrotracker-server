import { requireOptionalNativeModule } from 'expo';

/**
 * Android's Home Screen widget; null on iOS, which has none. What it shows is
 * made in src/widget; here the phone only keeps it and draws it.
 */
export const widget = requireOptionalNativeModule<{
  /** Keeps `{days: {date: WidgetDay}}`, as JSON, and draws the widgets; null clears them. Calls keep their order. */
  show: (snapshot: string | null) => Promise<void>;
  /** Whether the widget was tapped since the last call. */
  takeTap: () => boolean;
  addListener: (event: 'onTap', fn: () => void) => { remove: () => void };
}>('DayWidget');
