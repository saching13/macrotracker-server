import { ListRow, Section } from '@macrotracker/native-ui';
import { body } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMetrics } from '../data/body-hooks';
import { routes } from '../navigation/routes';
import { MetricRow } from './metric-row';

/** Body's measurements: the pinned ones first, then the others shown. */
export function MeasurementsSection() {
  const router = useRouter();
  const metrics = useMetrics();
  if (!metrics) return null;
  const { visible, pinned, series } = metrics;
  return (
    <Section title="Measurements">
      {[...pinned, ...visible.filter((key) => !pinned.includes(key))].map((key) => (
        <MetricRow
          key={key}
          metric={body.metricByKey(key)!}
          series={series[key]!}
          pinned={pinned.includes(key)}
        />
      ))}
      <ListRow title="Log Measurements" tone="tint" onPress={() => router.navigate(routes.measure())} />
      <ListRow title="All Measurements" onPress={() => router.navigate('/measurements')} />
    </Section>
  );
}
