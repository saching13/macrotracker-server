import { Page } from '@macrotracker/native-ui';
import { useMeasuredDay } from '../navigation/routes';

/** Log Measurements, for one day. Not built yet. */
export function MeasureScreen() {
  useMeasuredDay();
  return <Page>{null}</Page>;
}
