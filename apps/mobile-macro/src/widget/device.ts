import { widget } from '../../modules/widget';
import type { WidgetSnapshot } from './snapshot';

/** Whether this phone's app has a widget: Android only. */
export const hasWidget = widget !== null;

/** Replaces what the widget shows; null clears it. Later calls win. */
export const showOnWidget = async (snapshot: WidgetSnapshot | null): Promise<void> =>
  widget?.show(snapshot && JSON.stringify(snapshot));

/** Each tap on the widget once, also the one that started the app. Returns how to stop. */
export function onWidgetTap(open: () => void): () => void {
  if (!widget) return () => undefined;
  // The phone keeps a tap until it's taken, whether or not anyone was listening.
  const take = () => {
    if (widget?.takeTap()) open();
  };
  const listening = widget.addListener('onTap', take);
  take();
  return () => listening.remove();
}
