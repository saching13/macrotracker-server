import { useLocalSearchParams } from 'expo-router';
import { ReportScreen } from '../src/stats/ui/report-screen';

export default function ReportRoute() {
  const { period, date } = useLocalSearchParams<{ period?: string; date?: string }>();
  const p = period === 'year' ? 'year' : 'month';
  const valid = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
  return <ReportScreen key={p} period={p} date={valid} />;
}
