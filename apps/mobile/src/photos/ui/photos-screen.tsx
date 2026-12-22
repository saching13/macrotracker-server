import {
  AppText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  Segmented,
  notify,
} from '@macrotracker/native-ui';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { type LiveSnapshot, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';
import { type PickResult, pickPhoto } from '../device';
import { type PhotoPose, photoDays, photoNames, posePairs } from '../photos';
import { usePhotos, useUploads } from '../provider';
import { PhotoGrid } from './photo-grid';

type Pick = (source: 'camera' | 'library') => Promise<PickResult>;

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'front', label: 'Front' },
  { value: 'side', label: 'Side' },
  { value: 'back', label: 'Back' },
] as const satisfies readonly { value: 'all' | PhotoPose; label: string }[];
type Filter = (typeof FILTERS)[number]['value'];

/**
 * Progress photos by day, filtered by pose, with upload problems above them.
 * The bar takes or chooses a photo and opens Compare.
 */
export function PhotosScreen({
  pick = pickPhoto,
}: {
  /** Tests: a fake camera and library. */
  pick?: Pick;
}) {
  const { snap } = useLiveWorkout();
  return (
    <>
      <Stack.Screen options={{ title: 'Photos' }} />
      {!snap?.loaded ? (
        <Loading />
      ) : moduleOn(snap.prefs, 'photos') ? (
        <Photos snap={snap} pick={pick} />
      ) : (
        <Page>
          <Section>
            <ListRow title="Progress photos are switched off. You can switch them on in Settings." />
          </Section>
        </Page>
      )}
    </>
  );
}

function Photos({ snap, pick }: { snap: LiveSnapshot; pick: Pick }) {
  const router = useRouter();
  const today = localDateOf(useNow(useIsFocused(), 60_000));
  const [filter, setFilter] = useState<Filter>('all');
  const rows = snap.photos;
  const days = useMemo(() => photoDays(rows, filter === 'all' ? null : filter), [rows, filter]);
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const pairs = useMemo(() => posePairs(rows), [rows]);

  // Alerts: the list may be scrolled away from anything shown in it.
  const start = async (source: 'camera' | 'library') => {
    let r: PickResult;
    try {
      r = await pick(source);
    } catch {
      notify(source === 'camera' ? 'Couldn’t Open the Camera' : 'Couldn’t Open Your Photos');
      return;
    }
    if (r.kind === 'denied') {
      notify('No Access to the Camera', 'Allow camera access in Settings to take progress photos.');
    } else if (r.kind === 'picked') {
      const { uri, width, height } = r.photo;
      router.push({
        pathname: '/photos/add',
        params: { uri, width: String(width), height: String(height) },
      });
    }
  };
  const compare = () => {
    const pair = pairs.find((x) => x.pose === filter);
    router.push(
      pair
        ? { pathname: '/photos/compare', params: { before: pair.before.id, after: pair.after.id } }
        : '/photos/compare',
    );
  };

  return (
    <>
      <HeaderActions
        actions={[
          { label: 'Compare', disabled: pairs.length === 0, onPress: compare },
          {
            icon: 'add',
            label: 'Add Photo',
            menu: [
              { key: 'camera', title: 'Take Photo', onPress: () => void start('camera') },
              { key: 'library', title: 'Choose Photo', onPress: () => void start('library') },
            ],
          },
        ]}
      />
      <PhotoGrid
        days={days}
        names={names}
        today={today}
        onOpen={(id) => router.push({ pathname: '/photos/[id]', params: { id } })}
        header={
          <>
            <UploadStatus />
            {rows.length > 0 ? (
              <Segmented name="Pose" options={FILTERS} value={filter} onChange={setFilter} />
            ) : null}
          </>
        }
        empty={
          <Section>
            <View style={styles.empty}>
              {rows.length === 0 ? (
                <>
                  <AppText>No progress photos yet.</AppText>
                  <AppText variant="subheadline" color="secondaryLabel">
                    Add one with the button at the top. They stay private: only your phones and your server
                    see them, without location or camera details.
                  </AppText>
                </>
              ) : (
                <AppText>No photos of that pose yet.</AppText>
              )}
            </View>
          </Section>
        }
      />
    </>
  );
}

/** Uploads waiting, paused (photos off on the server) or failed for good. */
function UploadStatus() {
  const photos = usePhotos();
  const s = useUploads();
  if (!photos || (s.pending === 0 && s.failed.length === 0)) return null;
  const waiting = `${s.pending} photo${s.pending === 1 ? '' : 's'}`;
  const status = s.paused
    ? `Photo uploads are paused: this server has progress photos switched off. ${waiting} waiting on this phone.`
    : s.pending > 0
      ? `${waiting} waiting to upload${s.uploading ? ' (uploading now)' : ''}.`
      : null;
  return (
    <Section>
      <View style={styles.status}>
        {status ? (
          <AppText variant="subheadline" color="secondaryLabel">
            {status}
          </AppText>
        ) : null}
        {s.failed.map((f) => (
          <AppText key={f.sha256} variant="subheadline" color="red">
            {`Couldn’t upload a photo. ${f.error?.message ?? ''}`.trim()}
          </AppText>
        ))}
      </View>
      {s.paused || s.failed.length > 0 ? (
        <ListRow title="Try Again" tone="tint" onPress={() => void photos.uploads.retryAll()} />
      ) : null}
      {s.failed.length > 0 ? (
        <ListRow
          title="Dismiss"
          tone="tint"
          onPress={() => {
            for (const f of s.failed) void photos.uploads.remove(f.sha256);
          }}
        />
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  empty: { padding: 16, gap: 4 },
  status: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
});
