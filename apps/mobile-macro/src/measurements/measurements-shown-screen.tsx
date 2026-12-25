import { ErrorText, Page, Section, SwitchRow } from '@macrotracker/native-ui';
import { body } from '@macrotracker/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { useMetrics } from '../data/body-hooks';
import { useActions } from '../data/provider';
import { messageOf } from '../log/logging';
import { DataNotice } from '../ui/data-notice';

/** Settings › Measurements Shown. Each switch is saved at once. */
export function MeasurementsShownScreen() {
  const metrics = useMetrics();
  const { setMetricVisible } = useActions();
  // By group, so that it shows beside the switch just tapped.
  const [error, setError] = useState<{ group: body.MetricGroup; text: string } | null>(null);
  if (!metrics) return <DataNotice />;
  const { visible, pinned } = metrics;
  const set = ({ key, group }: body.Metric, on: boolean) => {
    setError(null);
    setMetricVisible(key, on).catch((e: unknown) => setError({ group, text: messageOf(e) }));
  };
  return (
    <Page>
      {body.GROUPS.map(({ key: group, label }, i) => (
        <View key={group}>
          <Section
            title={label}
            footer={
              i === body.GROUPS.length - 1
                ? 'Hiding a measurement keeps its values. A pinned one is unpinned.'
                : undefined
            }
          >
            {body.METRICS.filter((m) => m.group === group).map((m) => (
              <SwitchRow
                key={m.key}
                title={m.label}
                subtitle={pinned.includes(m.key) ? 'Pinned' : undefined}
                value={visible.includes(m.key)}
                onChange={(on) => set(m, on)}
              />
            ))}
          </Section>
          <ErrorText>{error?.group === group ? error.text : null}</ErrorText>
        </View>
      ))}
    </Page>
  );
}
