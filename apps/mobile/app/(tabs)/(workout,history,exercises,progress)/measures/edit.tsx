import { useLocalSearchParams } from 'expo-router';
import { MeasureEditScreen } from '../../../../src/measures/ui/measure-edit';

export default function MeasureEditRoute() {
  const { date } = useLocalSearchParams<{ date?: string }>();
  return <MeasureEditScreen date={typeof date === 'string' && date ? date : null} />;
}
