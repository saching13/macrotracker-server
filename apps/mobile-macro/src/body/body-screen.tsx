import { AppText, GroupedList, ListRow, Section, TimeChart } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { usePlan, useWeights } from '../data/plan-hooks';
import type { PlanView } from '../data/plan';
import { UNDO_ROOM, UndoBar } from '../diary/undo-bar';
import { MeasurementsSection } from '../measurements/measurements-section';
import { routes } from '../navigation/routes';
import { SettingsButton } from '../navigation/settings-button';
import { useAddPhoto } from '../photos/ui/add-photo';
import { LatestPhotos } from '../photos/ui/latest-photos';
import { DataNotice } from '../ui/data-notice';
import { dateLabel } from '../ui/format';
import { useToday } from '../ui/today';
import { useWeightUnit } from '../ui/weight';
import { SyncNotice } from '../ui/sync-notice';
import { useDeleteWeight } from './use-delete-weight';
import { WeightRowView } from './weight-row';
import { byMonth, trendChart } from './weights';

/** The weight trend, the measurements, the latest photos, and every weigh-in under them. */
export function BodyScreen() {
  const router = useRouter();
  const today = useToday();
  const w = useWeightUnit();
  const view = usePlan();
  const weights = useWeights();
  const addPhoto = useAddPhoto();
  const { message, remove, undo } = useDeleteWeight();
  const sections = useMemo(() => byMonth(weights ?? [], today), [weights, today]);
  return (
    <>
      {/* `navigate`, not `push`: a double tap opens one. */}
      <SettingsButton
        before={[
          {
            icon: 'add',
            label: 'Add',
            menu: [
              { key: 'weight', title: 'Log Weight', onPress: () => router.navigate('/log-weight') },
              { key: 'measure', title: 'Log Measurements', onPress: () => router.navigate(routes.measure()) },
              {
                key: 'photo',
                title: 'Add Photo',
                submenu: [
                  { key: 'camera', title: 'Take Photo', onPress: () => void addPhoto('camera') },
                  { key: 'library', title: 'Choose Photo', onPress: () => void addPhoto('library') },
                ],
              },
            ],
          },
        ]}
      />
      {view && weights ? (
        <View style={styles.screen}>
          <GroupedList
            sections={sections}
            keyOf={(r) => r.id}
            bottomRoom={message ? UNDO_ROOM : 0}
            header={
              <View style={styles.header}>
                {!view.synced ? (
                  <Section>
                    <SyncNotice />
                  </Section>
                ) : sections.length > 0 ? (
                  <Trend view={view} />
                ) : (
                  <Empty />
                )}
                <MeasurementsSection />
                <LatestPhotos />
              </View>
            }
            empty={null}
            renderRow={(r) => <WeightRowView row={r} today={today} w={w} onDelete={remove} />}
          />
          {message ? <UndoBar message={message} onUndo={() => void undo()} /> : null}
        </View>
      ) : (
        <DataNotice />
      )}
    </>
  );
}

/** The trend now and over the last 30 days: a line, with the weigh-ins as dots. */
function Trend({ view: { profile, replay } }: { view: PlanView }) {
  const router = useRouter();
  const today = useToday();
  const w = useWeightUnit();
  const { line, dots } = useMemo(() => trendChart(replay, today), [replay, today]);
  if (profile === null) {
    return (
      <Section>
        <ListRow
          title="Set Up Your Plan"
          subtitle="See your weight trend"
          onPress={() => router.navigate('/setup')}
        />
      </Section>
    );
  }
  const now = line.at(-1);
  if (!now) return null;
  const weight = w.format(now.value);
  return (
    <Section title="Weight Trend">
      <View style={styles.trend}>
        <View accessible accessibilityLabel={`Trend weight now: ${weight}`}>
          <AppText variant="title2" style={styles.figures}>
            {weight}
          </AppText>
          <AppText variant="footnote" color="secondaryLabel">
            Trend weight now
          </AppText>
        </View>
        <TimeChart
          label="Weight trend, last 30 days"
          line={line}
          dots={dots}
          dateText={(d) => dateLabel(d, today)}
          valueText={(p) =>
            [
              p.line === null ? null : `Trend ${w.format(p.line)}`,
              p.dot === null ? null : `weigh-in ${w.format(p.dot)}`,
            ]
              .filter(Boolean)
              .join(', ')
          }
        />
      </View>
    </Section>
  );
}

function Empty() {
  return (
    <Section>
      <View style={styles.empty}>
        <AppText>No weigh-ins yet.</AppText>
        <AppText variant="subheadline" color="secondaryLabel">
          Log your weight with the + button to see its trend here.
        </AppText>
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { gap: 24 },
  trend: { padding: 16, gap: 12 },
  figures: { fontVariant: ['tabular-nums'] },
  empty: { padding: 16, gap: 4 },
});
