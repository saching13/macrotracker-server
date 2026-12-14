import { radius, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, Text, View, useWindowDimensions } from 'react-native';
import { dayLabel } from '../../routines/planned';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Button } from '../../ui';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { ActionSheet } from '../../workout/ui/sheet';
import { POSE_LABEL, defaultPair, frameSize } from '../photos';
import { usePhotoImage, usePhotos } from '../provider';
import { ImagePlaceholder } from './photo-image';

/**
 * One photo, as large as the screen allows, with its pose, date and note;
 * compare it, edit its tags, or delete it. Viewing one of this phone's photos
 * checks the server has it, and queues it for upload again when it doesn't.
 */
export function PhotoViewScreen({ id }: { id: string }) {
  const { snap } = useLiveWorkout();
  const photos = usePhotos();
  const router = useRouter();
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const row = snap?.loaded ? (snap.photos.find((p) => p.id === id) ?? null) : null;
  const image = usePhotoImage(row, { verify: true });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!snap?.loaded || !photos) return <Loading title="Photo" />;
  if (!row) {
    return (
      <StackPage title="Photo">
        <Body secondary>This photo was deleted.</Body>
      </StackPage>
    );
  }
  const today = localDateOf(Date.now());
  const frame = frameSize(row, width - space.l * 2, height * 0.6);
  const pair = defaultPair(snap.photos, row.id);
  const remove = () => {
    setBusy(true);
    setError(null);
    photos.remove(row.id).then(
      () => router.back(),
      (e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };

  return (
    <StackPage title={`${POSE_LABEL[row.pose]} · ${row.date}`}>
      <View
        style={{
          width: frame.width,
          height: frame.height,
          alignSelf: 'center',
          borderRadius: radius.card,
          overflow: 'hidden',
          backgroundColor: colors.fill,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {image.kind === 'local' ? (
          <Image
            accessibilityLabel={`${POSE_LABEL[row.pose]} photo, ${row.date}`}
            source={{ uri: image.uri }}
            style={{ width: frame.width, height: frame.height }}
            resizeMode="contain"
          />
        ) : (
          <ImagePlaceholder state={image} />
        )}
      </View>
      <View style={{ marginTop: space.l, gap: space.xs }}>
        <Text style={[typography.headline, { color: colors.label }]}>
          {POSE_LABEL[row.pose]} · {dayLabel(row.date, today)}
        </Text>
        {row.note ? <Text style={[typography.body, { color: colors.label }]}>{row.note}</Text> : null}
      </View>
      {error ? (
        <Text
          style={[typography.footnote, { color: colors.danger, marginTop: space.m }]}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: space.xl, gap: space.m }}>
        <Button
          title="Compare before and after"
          disabled={!pair}
          onPress={() =>
            pair &&
            router.push({
              pathname: '/photos/compare',
              params: { before: pair.before.id, after: pair.after.id },
            })
          }
        />
        {!pair ? <Body secondary>Take another {row.pose} photo to compare them.</Body> : null}
        <Button
          title="Edit pose, date or note"
          tone="tonal"
          onPress={() => router.push({ pathname: '/photos/add', params: { id: row.id } })}
        />
        <Button title="Delete photo" tone="danger" disabled={busy} onPress={() => setConfirm(true)} />
      </View>
      <ActionSheet
        visible={confirm}
        onClose={() => setConfirm(false)}
        title="Delete this photo from all your devices and your server?"
        actions={[{ label: 'Delete photo', tone: 'danger', onPress: remove }]}
      />
    </StackPage>
  );
}
