import { AppText, HeaderActions, ListRow, Loading, Section, Segmented } from '@macrotracker/native-ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PHOTO_POSES, POSE_LABEL, type PhotoPose, photoDays, photoNames, posePairs } from '../photos';
import type { Picked } from '../pipeline';
import { usePhotos, useUploads } from '../provider';
import type { PhotoRow } from '../types';
import { PhotoGrid } from './photo-grid';
import { type Pick, startPhoto } from './start-photo';

type Filter = 'all' | PhotoPose;
const POSES: readonly PhotoPose[] = ['front', 'side', 'back'];

/** All, the poses offered, and others there are photos of; Other shows under All. */
const filtersFor = (rows: readonly PhotoRow[], offered: readonly PhotoPose[]) => [
  { value: 'all' as Filter, label: 'All' },
  ...PHOTO_POSES.filter((p) => p !== 'other' && (offered.includes(p) || rows.some((r) => r.pose === p))).map(
    (value) => ({ value: value as Filter, label: POSE_LABEL[value] }),
  ),
];

export interface PhotosGridProps {
  /** The photo rows; null while they're read. */
  rows: readonly PhotoRow[] | null;
  /** The local date. */
  today: string;
  /** `pose`: only the photos of this one are shown. */
  onOpen: (id: string, pose?: PhotoPose) => void;
  /** A photo was taken or chosen: open the form with it. */
  onAdd: (photo: Picked) => void;
  /** Opens Compare, on these two when a pose with two photos is shown. */
  onCompare: (before?: string, after?: string) => void;
  /** The camera and the photo library (tests: a fake one). */
  pick?: Pick;
  /** The poses to filter by; front, side and back when left out. */
  poses?: readonly PhotoPose[];
  /** One line at the top, in place of what the uploads are doing: for a server that doesn't store photos. */
  status?: string;
  /** Compare has something to show without two photos of a pose. */
  alwaysCompare?: boolean;
  /**
   * An upload the server refused can't be dismissed, which would hide that the
   * photo is only here: it names its photo and opens it instead.
   */
  keepFailed?: boolean;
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
  pick,
  poses = POSES,
  status,
  alwaysCompare = false,
  keepFailed = false,
}: PhotosGridProps & { rows: readonly PhotoRow[] }) {
  const [chosen, setFilter] = useState<Filter>('all');
  const filters = useMemo(() => filtersFor(rows, poses), [rows, poses]);
  // A pose that's no longer there leaves all of them.
  const filter = filters.some((f) => f.value === chosen) ? chosen : 'all';
  const days = useMemo(() => photoDays(rows, filter === 'all' ? null : filter), [rows, filter]);
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const pairs = useMemo(() => posePairs(rows), [rows]);

  const start = async (source: 'camera' | 'library') => {
    const photo = await startPhoto(source, pick);
    if (photo) onAdd(photo);
  };
  const compare = () => {
    const pair = pairs.find((x) => x.pose === filter);
    onCompare(pair?.before.id, pair?.after.id);
  };

  return (
    <>
      <HeaderActions
        actions={[
          { label: 'Compare', disabled: pairs.length === 0 && !alwaysCompare, onPress: compare },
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
        onOpen={(id) => (filter === 'all' ? onOpen(id) : onOpen(id, filter))}
        header={
          <>
            {status ? (
              <AppText variant="subheadline" color="secondaryLabel" style={styles.line}>
                {status}
              </AppText>
            ) : (
              <UploadStatus photo={keepFailed ? { rows, names, onOpen } : null} />
            )}
            {rows.length > 0 && filters.length > 2 ? (
              <Segmented name="Pose" options={filters} value={filter} onChange={setFilter} />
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
                    {status
                      ? 'Add one with the button at the top. They’re saved without location or camera details.'
                      : 'Add one with the button at the top. They stay private: only your phones and your server see them, without location or camera details.'}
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
function UploadStatus({
  photo,
}: {
  /** To name the photos that failed and open them; null offers to dismiss them. */
  photo: {
    rows: readonly PhotoRow[];
    names: ReadonlyMap<string, string>;
    onOpen: (id: string) => void;
  } | null;
}) {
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
      {status || !photo ? (
        <View style={styles.status}>
          {status ? (
            <AppText variant="subheadline" color="secondaryLabel">
              {status}
            </AppText>
          ) : null}
          {photo
            ? null
            : s.failed.map((f) => (
                <AppText key={f.sha256} variant="subheadline" color="red">
                  {`Couldn’t upload a photo. ${f.error?.message ?? ''}`.trim()}
                </AppText>
              ))}
        </View>
      ) : null}
      {photo
        ? s.failed.map((f) => {
            const row = photo.rows.find((r) => r.blob_sha256 === f.sha256);
            return (
              <ListRow
                key={f.sha256}
                title="Couldn’t Upload"
                value={(row && photo.names.get(row.id)) ?? 'Photo'}
                subtitle={f.error?.message}
                onPress={row ? () => photo.onOpen(row.id) : undefined}
              />
            );
          })
        : null}
      {s.paused || s.failed.length > 0 ? (
        <ListRow title="Try Again" tone="tint" onPress={() => void photos.uploads.retryAll()} />
      ) : null}
      {!photo && s.failed.length > 0 ? (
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
  line: { paddingHorizontal: 16 },
  status: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
});
