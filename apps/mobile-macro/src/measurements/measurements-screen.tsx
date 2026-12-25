import { HeaderActions, ListRow, Page, Section } from '@macrotracker/native-ui';
import { body } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMetrics } from '../data/body-hooks';
import { routes } from '../navigation/routes';
import { DataNotice } from '../ui/data-notice';
import { MetricRow } from './metric-row';

/** All Measurements: the pinned ones, the others shown by group, and hidden ones that have values. */
export function MeasurementsScreen() {
  const router = useRouter();
  const metrics = useMetrics();
  if (!metrics) return <DataNotice />;
  const { visible, pinned, series } = metrics;
  const others = body.METRICS.filter((m) => visible.includes(m.key) && !pinned.includes(m.key));
  const sections = [
    { title: 'Pinned', list: pinned.map((key) => body.metricByKey(key)!) },
    ...body.GROUPS.map((g) => ({ title: g.label, list: others.filter((m) => m.group === g.key) })),
    {
      title: 'Not Shown',
      // A hidden ratio has nothing of its own to get back to.
      list: body.METRICS.filter(
        (m) => m.kind !== 'ratio' && !visible.includes(m.key) && series[m.key]!.length > 0,
      ),
    },
  ];
  return (
    <>
      <HeaderActions
        actions={[
          { icon: 'add', label: 'Log Measurements', onPress: () => router.navigate(routes.measure()) },
        ]}
      />
      <Page>
        {sections.map(({ title, list }) =>
          list.length === 0 ? null : (
            <Section key={title} title={title}>
              {list.map((m) => (
                <MetricRow key={m.key} metric={m} series={series[m.key]!} pinned={pinned.includes(m.key)} />
              ))}
            </Section>
          ),
        )}
        <Section footer="Choose which measurements Body and Log Measurements have.">
          <ListRow
            title="Measurements Shown"
            // With Settings under it, which has the sheet's Close.
            onPress={() => router.navigate('/measurements-shown', { withAnchor: true })}
          />
        </Section>
      </Page>
    </>
  );
}
