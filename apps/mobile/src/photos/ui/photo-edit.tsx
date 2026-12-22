import { apple } from '@macrotracker/design-tokens';
import {
  ErrorText,
  FieldRow,
  HeaderActions,
  Loading,
  Page,
  Section,
  Segmented,
  useAppTheme,
} from '@macrotracker/native-ui';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, Keyboard, StyleSheet, TextInput, useWindowDimensions } from 'react-native';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { ProgressPhotoRow } from '../../workout/types';
import { PHOTO_POSES, POSE_LABEL, type PhotoPose, frameSize } from '../photos';
import type { Picked } from '../pipeline';
import { type Photos, usePhotos } from '../provider';

const POSES = PHOTO_POSES.map((value) => ({ value, label: POSE_LABEL[value] }));

/**
 * Tagging a photo: its pose, date and an optional note. For a new photo
 * (`picked`) saving runs the pipeline (resize, strip, hash, store, row,
 * upload); for an existing one (`id`) it changes the row only.
 */
export function PhotoEditScreen({ picked, id }: { picked: Picked | null; id: string | null }) {
  const { snap } = useLiveWorkout();
  const photos = usePhotos();
  const router = useRouter();
  const ready = snap?.loaded && photos;
  const row = ready && id ? (snap.photos.find((p) => p.id === id) ?? null) : null;
  return (
    <>
      <Stack.Screen options={{ title: id ? 'Edit Photo' : 'New Photo' }} />
      {ready && (id ? row : picked) ? (
        <Editor key={id ?? picked?.uri} photos={photos} row={row} picked={id ? null : picked} />
      ) : (
        <>
          <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
          <HeaderActions actions={[{ label: 'Save', prominent: true, disabled: true }]} />
          {ready ? (
            <Page>
              <ErrorText>
                {id
                  ? 'This photo isn’t on this phone. It was deleted, or hasn’t synced yet.'
                  : 'No photo was picked.'}
              </ErrorText>
            </Page>
          ) : (
            <Loading />
          )}
        </>
      )}
    </>
  );
}

function Editor({
  photos,
  row,
  picked,
}: {
  photos: Photos;
  row: ProgressPhotoRow | null;
  picked: Picked | null;
}) {
  const router = useRouter();
  const { colors, scheme } = useAppTheme();
  const { width, height } = useWindowDimensions();
  // The tags as they were when editing began, to tell whether anything changed.
  const [base] = useState(() => ({
    pose: row?.pose ?? ('front' as PhotoPose),
    date: row?.date ?? localDateOf(Date.now()),
    note: row?.note ?? '',
  }));
  const [pose, setPose] = useState(base.pose);
  const [date, setDate] = useState(base.date);
  const [note, setNote] = useState(base.note);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A new photo is itself unsaved: one from the camera is nowhere else.
  const leave = useUnsavedChanges(
    picked !== null || pose !== base.pose || date !== base.date || note !== base.note,
  );

  const save = async () => {
    setError(null);
    setBusy(true);
    const input = { pose, date: date.trim(), note };
    try {
      if (row) await photos.edit(row, input);
      else if (picked) await photos.add(picked, input);
      leave(() => router.back());
    } catch (e) {
      // The message is by the fields, where the keyboard may be.
      Keyboard.dismiss();
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const preview = picked ? frameSize(picked, width - margin * 2, height * 0.35) : null;
  return (
    <Page>
      <HeaderActions
        placement="left"
        actions={[{ label: 'Cancel', disabled: busy, onPress: () => router.back() }]}
      />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: busy, onPress: () => void save() }]}
      />
      {picked && preview ? (
        <Image
          accessible
          accessibilityRole="image"
          accessibilityLabel="The new photo"
          accessibilityIgnoresInvertColors
          source={{ uri: picked.uri }}
          style={[styles.preview, preview]}
          resizeMode="cover"
        />
      ) : null}
      <Segmented name="Pose" options={POSES} value={pose} onChange={setPose} />
      <ErrorText>{error}</ErrorText>
      <Section>
        <FieldRow
          title="Date"
          value={date}
          onChangeText={setDate}
          placeholder="YYYY-MM-DD"
          keyboardType="numbers-and-punctuation"
          keyboardAppearance={scheme}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </Section>
      <Section
        footer={
          picked
            ? 'Saved smaller (2048 px at most) and without location or camera details, then uploaded to your server.'
            : undefined
        }
      >
        <TextInput
          accessibilityLabel="Note"
          value={note}
          onChangeText={setNote}
          placeholder="Note"
          placeholderTextColor={colors.tertiaryLabel}
          keyboardAppearance={scheme}
          multiline
          style={[apple.text.body, styles.note, { color: colors.label }]}
        />
      </Section>
    </Page>
  );
}

const { margin } = apple.metrics;
const styles = StyleSheet.create({
  preview: { borderRadius: 16, alignSelf: 'center' },
  note: { minHeight: 88, padding: margin, textAlignVertical: 'top' },
});
