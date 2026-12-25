import { apple } from '@macrotracker/design-tokens';
import {
  AppButton,
  AppText,
  ErrorText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  confirm,
  useAppTheme,
} from '@macrotracker/native-ui';
import { useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, View, useWindowDimensions } from 'react-native';
import { dayLabel } from '../dates';
import { POSE_LABEL, defaultPair, frameSize, photoNames } from '../photos';
import { type Photos, usePhotoImage, usePhotos } from '../provider';
import type { PhotoRow } from '../types';
import { ImagePlaceholder, whyMissing } from './photo-image';

export interface PhotoViewerProps {
  id: string;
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
 * One photo, as wide as the screen, with its pose, date and note; compare it,
 * edit its tags, or delete it. Viewing one of this phone's photos checks the
 * server has it, and queues it for upload again when it doesn't.
 */
export function PhotoViewer({ id, rows, ...rest }: PhotoViewerProps) {
  const photos = usePhotos();
  // Tried again: a new key asks for the image again.
  const [attempt, setAttempt] = useState(0);
  // A photo deleted here stays on screen while the screen closes.
  const [deleted, setDeleted] = useState<PhotoRow | null>(null);
  const row = rows ? (rows.find((p) => p.id === id) ?? deleted) : null;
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
      key={`${id}:${attempt}`}
      {...rest}
      row={row}
      rows={rows}
      photos={photos}
      onRetry={() => setAttempt((n) => n + 1)}
      onDeleting={setDeleted}
    />
  );
}

function Photo({
  row,
  rows,
  today,
  photos,
  onEdit,
  onCompare,
  onDeleted,
  caption,
  onlyHere = false,
  onRetry,
  onDeleting,
}: Omit<PhotoViewerProps, 'id' | 'rows'> & {
  row: PhotoRow;
  rows: readonly PhotoRow[];
  photos: Photos;
  onRetry: () => void;
  onDeleting: (row: PhotoRow | null) => void;
}) {
  const { colors } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const image = usePhotoImage(row, { verify: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const frame = frameSize(row, width, height * 0.7);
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
    onDeleting(row);
    try {
      await photos.remove(row.id);
      onDeleted();
    } catch (e) {
      onDeleting(null);
      asking.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Page>
      <HeaderActions actions={[{ label: 'Edit', disabled: busy, onPress: () => onEdit(row.id) }]} />
      <View style={[styles.frame, { minHeight: frame.height, backgroundColor: colors.fill }]}>
        {image.kind === 'local' ? (
          <Image
            accessible
            accessibilityRole="image"
            accessibilityIgnoresInvertColors
            accessibilityLabel={names.get(row.id) ?? 'Photo'}
            source={{ uri: image.uri }}
            style={frame}
            resizeMode="contain"
          />
        ) : (
          <>
            <ImagePlaceholder state={image} />
            {whyMissing(image) ? <AppButton title="Try Again" kind="plain" onPress={onRetry} /> : null}
          </>
        )}
      </View>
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
  // To the screen's edges, past the page's margins.
  frame: { marginHorizontal: -margin, marginTop: -margin, alignItems: 'center', justifyContent: 'center' },
  about: { paddingHorizontal: margin, paddingVertical: 12, gap: 2 },
  note: { marginTop: 8 },
});
