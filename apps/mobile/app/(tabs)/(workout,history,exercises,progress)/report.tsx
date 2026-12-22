import { useLocalSearchParams } from 'expo-router';
import { reportDateParam } from '../../../src/stats/view';
import { ReportScreen } from '../../../src/stats/ui/report-screen';
import { localDateOf } from '../../../src/workout/live';

export default function ReportRoute() {
  const { period, date } = useLocalSearchParams<{ period?: string; date?: string }>();
  const p = period === 'year' ? 'year' : 'month';
  const valid = reportDateParam(p, typeof date === 'string' ? date : undefined, localDateOf(Date.now()));
  // Another link opened over this one starts again from its own period and date.
  return <ReportScreen key={`${p} ${valid ?? ''}`} period={p} date={valid} />;
}
