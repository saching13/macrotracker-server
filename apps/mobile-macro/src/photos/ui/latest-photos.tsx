import { apple } from '@macrotracker/design-tokens';
import { byNewest, photoNames, PhotoThumb } from '@macrotracker/mobile-photos';
import { AppText, ListRow, MenuRow, Section, useLargeText } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';
import { routes } from '../../navigation/routes';
import { useToday } from '../../ui/today';
import { usePhotoRows } from '../provider';
import { useAddPhoto } from './add-photo';
import { usePhotosProblem } from './photos-notice';

const { margin } = apple.metrics;
const GAP = 8;

/** The three latest photos, with Add Photo, All Photos and Compare: a section of Body. */
export function LatestPhotos() {
  const rows = usePhotoRows();
  const problem = usePhotosProblem();
  const today = useToday();
  const router = useRouter();
  const add = useAddPhoto();
  const { width } = useWindowDimensions();
  const columns = useLargeText() ? 2 : 3;
  // Inside the page's margins, and the section's own.
  const size = Math.floor((width - margin * 4 - GAP * (columns - 1)) / columns);
  const latest = useMemo(() => [...(rows ?? [])].sort(byNewest).slice(0, 3), [rows]);
  const names = useMemo(() => photoNames(rows ?? [], today), [rows, today]);
  if (problem !== null || rows === null) {
    return (
      <Section title="Photos">
        <View style={styles.text}>
          {problem === null ? (
            <ActivityIndicator accessibilityLabel="Loading" style={styles.spinner} />
          ) : (
            <AppText color="secondaryLabel">{problem}</AppText>
          )}
        </View>
      </Section>
    );
  }
  return (
    <Section title="Photos">
      {latest.length > 0 ? (
        <View testID="latest-photos" style={styles.photos}>
          {latest.map((row) => (
            <PhotoThumb
              key={row.id}
              row={row}
              name={names.get(row.id) ?? 'Photo'}
              size={size}
              // `navigate`, not `push`: a double tap opens one.
              onPress={() => router.navigate(routes.photo(row.id))}
            />
          ))}
        </View>
      ) : (
        <View style={styles.text}>
          <AppText>No progress photos yet.</AppText>
        </View>
      )}
      <MenuRow
        title="Add Photo"
        tone="tint"
        testID="add-photo"
        items={[
          { key: 'camera', title: 'Take Photo', onPress: () => void add('camera') },
          { key: 'library', title: 'Choose Photo', onPress: () => void add('library') },
        ]}
      />
      {latest.length > 0 ? (
        <ListRow title="All Photos" testID="all-photos" onPress={() => router.navigate('/photos')} />
      ) : null}
      <ListRow title="Compare" testID="compare" onPress={() => router.navigate(routes.compare())} />
    </Section>
  );
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, padding: margin },
  text: { padding: margin },
  spinner: { alignSelf: 'flex-start' },
});
