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
import { type ReactNode, useRef, useState } from 'react';
import { Image, Keyboard, StyleSheet, TextInput, useWindowDimensions } from 'react-native';
import { PHOTO_POSES, POSE_LABEL, type PhotoPose, frameSize } from '../photos';
import type { Picked } from '../pipeline';
import { type Photos, usePhotos } from '../provider';
import type { PhotoRow } from '../types';

export interface PhotoEditorProps {
  /** A new photo, from the camera or the library. */
  picked: Picked | null;
  /** An existing photo's id, to change its tags. */
  id: string | null;
  /** The photo rows; null while they're read. */
  rows: readonly PhotoRow[] | null;
  /** The local date: a new photo's, until it's changed. */
  today: string;
  /** Closes the form. */
  onClose: () => void;
  /**
   * The app's hook that asks before a form with unsaved changes closes. It
   * returns how to leave without asking. Always the same function.
   */
  useUnsavedChanges: (dirty: boolean) => (go: () => void) => void;
  /** The poses to choose from, beside the photo's own; all of them when left out. */
  poses?: readonly PhotoPose[];
  /** The app's own row to choose the date with, instead of a text field. */
  dateRow?: (date: string, onChange: (date: string) => void) => ReactNode;
  /** The server doesn't store photos: nothing is said of an upload. */
  onlyHere?: boolean;
}

/**
 * Tagging a photo: its pose, date and an optional note. For a new photo
 * (`picked`) saving runs the pipeline (resize, strip, hash, store, row,
 * upload); for an existing one (`id`) it changes the row only.
 */
export function PhotoEditor({ picked, id, rows, today, onClose, ...rest }: PhotoEditorProps) {
  const photos = usePhotos();
  const ready = rows && photos;
  const row = ready && id ? (rows.find((p) => p.id === id) ?? null) : null;
  return (
    <>
      {ready && (id ? row : picked) ? (
        <Editor
          key={id ?? picked?.uri}
          photos={photos}
          row={row}
          picked={id ? null : picked}
          today={today}
          onClose={onClose}
          {...rest}
        />
      ) : (
        <>
          <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: onClose }]} />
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
  today,
  onClose,
  useUnsavedChanges,
  poses = PHOTO_POSES,
  dateRow,
  onlyHere = false,
}: Omit<PhotoEditorProps, 'id' | 'rows'> & {
  photos: Photos;
  row: PhotoRow | null;
}) {
  const { colors, scheme } = useAppTheme();
  const { width, height } = useWindowDimensions();
  // The tags as they were when editing began, to tell whether anything changed.
  const [base] = useState(() => ({
    pose: row?.pose ?? poses[0] ?? ('front' as PhotoPose),
    date: row?.date ?? today,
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

  const saving = useRef(false);
  const save = async () => {
    // A second tap can come before the first one's change is drawn.
    if (saving.current) return;
    saving.current = true;
    setError(null);
    setBusy(true);
    const input = { pose, date: date.trim(), note };
    try {
      if (row) await photos.edit(row, input);
      else if (picked) await photos.add(picked, input);
      leave(onClose);
    } catch (e) {
      // The message is by the fields, where the keyboard may be.
      Keyboard.dismiss();
      saving.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const offered = PHOTO_POSES.filter((p) => poses.includes(p) || p === base.pose).map((value) => ({
    value,
    label: POSE_LABEL[value],
  }));
  const preview = picked ? frameSize(picked, width - margin * 2, height * 0.35) : null;
  return (
    <Page>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: onClose }]} />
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
      {offered.length > 1 ? (
        <Segmented name="Pose" options={offered} value={pose} onChange={setPose} />
      ) : null}
      <ErrorText>{error}</ErrorText>
      <Section>
        {dateRow ? (
          dateRow(date, setDate)
        ) : (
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
        )}
      </Section>
      <Section
        footer={
          picked
            ? `Saved smaller (2048 px at most) and without location or camera details${onlyHere ? '' : ', then uploaded to your server'}.`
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
