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
import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Image, StyleSheet, View, useWindowDimensions } from 'react-native';
import { dayLabel } from '../../history/feed';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { ProgressPhotoRow } from '../../workout/types';
import { POSE_LABEL, defaultPair, frameSize, photoNames } from '../photos';
import { type Photos, usePhotoImage, usePhotos } from '../provider';
import { ImagePlaceholder, whyMissing } from './photo-image';

/**
 * One photo, as wide as the screen, with its pose, date and note; compare it,
 * edit its tags, or delete it. Viewing one of this phone's photos checks the
 * server has it, and queues it for upload again when it doesn't.
 */
export function PhotoViewScreen({ id }: { id: string }) {
  const { snap } = useLiveWorkout();
  const photos = usePhotos();
  // Tried again: a new key asks for the image again.
  const [attempt, setAttempt] = useState(0);
  // A photo deleted here stays on screen while the screen closes.
  const [deleted, setDeleted] = useState<ProgressPhotoRow | null>(null);
  const row = snap?.loaded ? (snap.photos.find((p) => p.id === id) ?? deleted) : null;
  return (
    <>
      <Stack.Screen options={{ title: 'Photo' }} />
      {!snap?.loaded || !photos ? (
        <Loading />
      ) : row ? (
        <Photo
          key={`${id}:${attempt}`}
          row={row}
          rows={snap.photos}
          photos={photos}
          onRetry={() => setAttempt((n) => n + 1)}
          onDeleting={setDeleted}
        />
      ) : (
        <Page>
          <ErrorText>This photo isn’t on this phone. It was deleted, or hasn’t synced yet.</ErrorText>
        </Page>
      )}
    </>
  );
}

function Photo({
  row,
  rows,
  photos,
  onRetry,
  onDeleting,
}: {
  row: ProgressPhotoRow;
  rows: readonly ProgressPhotoRow[];
  photos: Photos;
  onRetry: () => void;
  onDeleting: (row: ProgressPhotoRow | null) => void;
}) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const image = usePhotoImage(row, { verify: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = localDateOf(Date.now());
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const frame = frameSize(row, width, height * 0.7);
  const pair = defaultPair(rows, row.id);

  const remove = async () => {
    const ok = await confirm({
      title: 'Delete This Photo?',
      message: 'It’s deleted from all your devices and your server.',
      action: 'Delete Photo',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    onDeleting(row);
    try {
      await photos.remove(row.id);
      router.back();
    } catch (e) {
      onDeleting(null);
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Page>
      <HeaderActions
        actions={[
          {
            label: 'Edit',
            disabled: busy,
            onPress: () => router.push({ pathname: '/photos/add', params: { id: row.id } }),
          },
        ]}
      />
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
          onPress={() =>
            pair &&
            router.push({
              pathname: '/photos/compare',
              params: { before: pair.before.id, after: pair.after.id },
            })
          }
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
