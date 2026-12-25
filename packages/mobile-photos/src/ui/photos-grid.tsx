import {
  AppText,
  HeaderActions,
  ListRow,
  Loading,
  Section,
  Segmented,
  notify,
} from '@macrotracker/native-ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { type PickResult, pickPhoto } from '../device';
import { type PhotoPose, photoDays, photoNames, posePairs } from '../photos';
import type { Picked } from '../pipeline';
import { usePhotos, useUploads } from '../provider';
import type { PhotoRow } from '../types';
import { PhotoGrid } from './photo-grid';

type Pick = (source: 'camera' | 'library') => Promise<PickResult>;

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'front', label: 'Front' },
  { value: 'side', label: 'Side' },
  { value: 'back', label: 'Back' },
] as const satisfies readonly { value: 'all' | PhotoPose; label: string }[];
type Filter = (typeof FILTERS)[number]['value'];

export interface PhotosGridProps {
  /** The photo rows; null while they're read. */
  rows: readonly PhotoRow[] | null;
  /** The local date. */
  today: string;
  onOpen: (id: string) => void;
  /** A photo was taken or chosen: open the form with it. */
  onAdd: (photo: Picked) => void;
  /** Opens Compare, on these two when a pose with two photos is shown. */
  onCompare: (before?: string, after?: string) => void;
  /** The camera and the photo library (tests: a fake one). */
  pick?: Pick;
}

/**
 * Progress photos by day, filtered by pose, with upload problems above them.
 * The bar takes or chooses a photo and opens Compare.
 */
export function PhotosGrid({ rows, ...rest }: PhotosGridProps) {
  return rows ? <Photos rows={rows} {...rest} /> : <Loading />;
}

function Photos({
  rows,
  today,
  onOpen,
  onAdd,
  onCompare,
  pick = pickPhoto,
}: PhotosGridProps & { rows: readonly PhotoRow[] }) {
  const [filter, setFilter] = useState<Filter>('all');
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
      onAdd(r.photo);
    }
  };
  const compare = () => {
    const pair = pairs.find((x) => x.pose === filter);
    onCompare(pair?.before.id, pair?.after.id);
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
        onOpen={onOpen}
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
