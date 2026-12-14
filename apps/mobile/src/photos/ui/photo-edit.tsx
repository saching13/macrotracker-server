import { radius, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, Text, View, useWindowDimensions } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { Segmented } from '../../stats/ui/charts';
import { useTheme } from '../../theme';
import { Body, Button, Field } from '../../ui';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { ProgressPhotoRow } from '../../workout/types';
import { PHOTO_POSES, POSE_LABEL, type PhotoPose, frameSize } from '../photos';
import type { Picked } from '../pipeline';
import { usePhotos } from '../provider';

/**
 * Tagging a photo: its pose, date and an optional note. For a new photo
 * (`picked`) saving runs the pipeline (resize, strip, hash, store, row,
 * upload); for an existing one (`id`) it changes the row only.
 */
export function PhotoEditScreen({ picked, id }: { picked: Picked | null; id: string | null }) {
  const { snap } = useLiveWorkout();
  const photos = usePhotos();
  const title = id ? 'Edit photo' : 'New photo';
  if (!snap?.loaded || !photos) return <Loading title={title} />;
  const row = id ? (snap.photos.find((p) => p.id === id) ?? null) : null;
  if (id && !row) {
    return (
      <StackPage title={title}>
        <Body secondary>This photo was deleted.</Body>
      </StackPage>
    );
  }
  if (!row && !picked) {
    return (
      <StackPage title={title}>
        <Body secondary>No photo was picked.</Body>
      </StackPage>
    );
  }
  return <Editor title={title} row={row} picked={picked} />;
}

function Editor({
  title,
  row,
  picked,
}: {
  title: string;
  row: ProgressPhotoRow | null;
  picked: Picked | null;
}) {
  const router = useRouter();
  const photos = usePhotos()!;
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [pose, setPose] = useState<PhotoPose>(row?.pose ?? 'front');
  const [date, setDate] = useState(row?.date ?? localDateOf(Date.now()));
  const [note, setNote] = useState(row?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = () => {
    setError(null);
    setBusy(true);
    const input = { pose, date: date.trim(), note };
    const done = row ? photos.edit(row, input) : photos.add(picked!, input);
    done.then(
      () => router.back(),
      (e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };

  const preview = picked ? frameSize(picked, width - space.l * 2, 360) : null;
  return (
    <StackPage title={title}>
      {picked && preview ? (
        <Image
          accessibilityIgnoresInvertColors
          source={{ uri: picked.uri }}
          style={{
            width: preview.width,
            height: preview.height,
            borderRadius: radius.card,
            alignSelf: 'center',
          }}
          resizeMode="cover"
        />
      ) : null}
      <View style={{ marginTop: space.l, gap: space.s }}>
        <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>POSE</Text>
        <Segmented name="Pose" options={PHOTO_POSES} labels={POSE_LABEL} value={pose} onChange={setPose} />
      </View>
      <Field
        label="Date"
        value={date}
        onChangeText={setDate}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" multiline />
      {picked ? (
        <Text style={[typography.footnote, { color: colors.secondaryLabel, marginTop: space.s }]}>
          Saved smaller (2048 px at most) and without location or camera details, then uploaded to your
          server.
        </Text>
      ) : null}
      {error ? (
        <Text
          style={[typography.footnote, { color: colors.danger, marginTop: space.m }]}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: space.xl }}>
        <Button title={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={save} />
      </View>
    </StackPage>
  );
}
