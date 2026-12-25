import { Page } from '@macrotracker/native-ui';
import { useMetricKey } from '../navigation/routes';

/** One measurement: its chart and entries. Not built yet. */
export function MetricScreen() {
  useMetricKey();
  return <Page>{null}</Page>;
}
