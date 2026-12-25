import { apple } from '@macrotracker/design-tokens';
import {
  AppText,
  ErrorText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  confirm,
} from '@macrotracker/native-ui';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel } from '../dates';
import { POSE_LABEL, type PhotoPose, defaultPair, photoDays, photoNames } from '../photos';
import { type Photos, usePhotos } from '../provider';
import type { PhotoRow } from '../types';
import { PhotoPager } from './photo-pager';

export interface PhotoViewerProps {
  /** The one to open with. */
  id: string;
  /** Go through the photos of this pose only, as the grid it was opened from shows them. */
  pose?: PhotoPose;
  /** The photo rows; null while they're read. */
  rows: readonly PhotoRow[] | null;
  /** The local date. */
  today: string;
  onEdit: (id: string) => void;
  /** Opens the comparison of these two. */
  onCompare: (before: string, after: string) => void;
  /** The photo is deleted: leave the screen. */
  onDeleted: () => void;
  /** What to say under the photo's pose, such as that day's weight. */
  caption?: (row: PhotoRow) => string | null;
  /** The server doesn't store photos: deleting one says it's nowhere else. */
  onlyHere?: boolean;
}

/**
 * One photo, as wide as the screen, with its pose, date and note, and the
 * others in the grid's order beside it; compare it, edit its tags, or delete
 * it. Viewing one of this phone's photos checks the server has it, and queues
 * it for upload again when it doesn't.
 */
export function PhotoViewer(p: PhotoViewerProps) {
  return <Viewer key={p.id} {...p} />;
}

function Viewer({ id, rows: latest, ...rest }: PhotoViewerProps) {
  const photos = usePhotos();
  const [shown, setShown] = useState(id);
  // While one is deleted here they stay as they were, until the screen has closed.
  const [kept, setKept] = useState<readonly PhotoRow[] | null>(null);
  const rows = kept ?? latest;
  const row = rows?.find((p) => p.id === shown);
  if (!rows || !photos) return <Loading />;
  if (!row) {
    return (
      <Page>
        <ErrorText>This photo isn’t on this phone. It was deleted, or hasn’t synced yet.</ErrorText>
      </Page>
    );
  }
  return (
    <Photo
      {...rest}
      row={row}
      rows={rows}
      photos={photos}
      onShow={setShown}
      onDeleting={(going) => setKept(going ? rows : null)}
    />
  );
}

/** In the grid's order; all of them when the one shown isn't of this pose (anymore). */
function inOrder(rows: readonly PhotoRow[], shown: PhotoRow, pose: PhotoPose | undefined): PhotoRow[] {
  return photoDays(rows, pose === shown.pose ? pose : null).flatMap((d) => d.photos);
}

function Photo({
  row,
  rows,
  pose,
  today,
  photos,
  onEdit,
  onCompare,
  onDeleted,
  caption,
  onlyHere = false,
  onShow,
  onDeleting,
}: Omit<PhotoViewerProps, 'id' | 'rows'> & {
  row: PhotoRow;
  rows: readonly PhotoRow[];
  photos: Photos;
  onShow: (id: string) => void;
  onDeleting: (going: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const all = useMemo(() => inOrder(rows, row, pose), [rows, row, pose]);
  const pair = defaultPair(rows, row.id);
  const about = caption?.(row);

  const asking = useRef(false);
  const remove = async () => {
    // A second tap can come before the question is up.
    if (asking.current) return;
    asking.current = true;
    const ok = await confirm({
      title: 'Delete This Photo?',
      message: onlyHere
        ? 'It’s only on this phone, so you can’t get it back.'
        : 'It’s deleted from all your devices and your server.',
      action: 'Delete Photo',
      destructive: true,
    });
    if (!ok) {
      asking.current = false;
      return;
    }
    setBusy(true);
    setError(null);
    onDeleting(true);
    try {
      await photos.remove(row.id);
      onDeleted();
    } catch (e) {
      onDeleting(false);
      asking.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Page>
      <HeaderActions actions={[{ label: 'Edit', disabled: busy, onPress: () => onEdit(row.id) }]} />
      <PhotoPager
        photos={all}
        index={all.indexOf(row)}
        names={names}
        locked={busy}
        onChange={(next) => {
          // An error is about the one shown.
          setError(null);
          onShow(next);
        }}
      />
      <Section>
        <View accessible style={styles.about}>
          <AppText variant="headline">{row.date === today ? 'Today' : dayLabel(row.date, today)}</AppText>
          <AppText variant="subheadline" color="secondaryLabel">
            {POSE_LABEL[row.pose]}
          </AppText>
          {about ? (
            <AppText variant="subheadline" color="secondaryLabel">
              {about}
            </AppText>
          ) : null}
          {row.note ? <AppText style={styles.note}>{row.note}</AppText> : null}
        </View>
      </Section>
      <Section
        footer={
          pair
            ? undefined
            : `Take another ${row.pose === 'other' ? 'photo with the pose Other' : `${row.pose} photo`} to compare them.`
        }
      >
        <ListRow
          title="Compare"
          disabled={!pair || busy}
          onPress={() => pair && onCompare(pair.before.id, pair.after.id)}
        />
      </Section>
      <ErrorText>{error}</ErrorText>
      <Section>
        <ListRow title="Delete Photo" tone="destructive" disabled={busy} onPress={() => void remove()} />
      </Section>
    </Page>
  );
}

const { margin } = apple.metrics;
const styles = StyleSheet.create({
  about: { paddingHorizontal: margin, paddingVertical: 12, gap: 2 },
  note: { marginTop: 8 },
});
