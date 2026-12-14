import { space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { FilterChips } from '../../stats/ui/charts';
import { useTheme } from '../../theme';
import { Body, Button, Card } from '../../ui';
import type { ProgressPhotoRow } from '../../workout/types';
import { type PickResult, pickPhoto } from '../device';
import { PHOTO_POSES, type PhotoPose, photoDays } from '../photos';
import { usePhotos, useUploads } from '../provider';
import { PhotoGrid } from './photo-grid';

/**
 * The Photos part of Measures: take or pick a photo, the upload status, and
 * the grid by date (filtered by pose). A photo opens full screen, with the
 * before/after comparison from there.
 */
export function PhotosSection({
  rows,
  today,
  pick = pickPhoto,
}: {
  rows: readonly ProgressPhotoRow[];
  today: string;
  /** Tests: a fake camera and library. */
  pick?: (source: 'camera' | 'library') => Promise<PickResult>;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const [pose, setPose] = useState<PhotoPose | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const days = useMemo(() => photoDays(rows, pose), [rows, pose]);

  const start = async (source: 'camera' | 'library') => {
    setNote(null);
    let r: PickResult;
    try {
      r = await pick(source);
    } catch {
      setNote(source === 'camera' ? 'Couldn’t open the camera.' : 'Couldn’t open your photos.');
      return;
    }
    if (r.kind === 'denied') {
      setNote('Allow camera access in Settings to take progress photos.');
      return;
    }
    if (r.kind === 'cancelled') return;
    router.push({
      pathname: '/photos/add',
      params: { uri: r.photo.uri, width: String(r.photo.width), height: String(r.photo.height) },
    });
  };

  return (
    <View style={{ gap: space.m }}>
      <View style={{ flexDirection: 'row', gap: space.m }}>
        <View style={{ flex: 1 }}>
          <Button title="Take photo" onPress={() => void start('camera')} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Choose photo" tone="tonal" onPress={() => void start('library')} />
        </View>
      </View>
      {note ? (
        <Text style={[typography.footnote, { color: colors.danger }]} accessibilityRole="alert">
          {note}
        </Text>
      ) : null}
      <UploadStatus />
      {rows.length === 0 ? (
        <Card>
          <View style={{ padding: space.l }}>
            <Body secondary>
              No progress photos yet. They stay private: only your phones and your server see them, without
              location or camera details.
            </Body>
          </View>
        </Card>
      ) : (
        <>
          <FilterChips name="Poses" values={PHOTO_POSES} value={pose} onChange={setPose} />
          {days.length === 0 ? (
            <Body secondary>No photos of that pose yet.</Body>
          ) : (
            <PhotoGrid
              days={days}
              today={today}
              onOpen={(id) => router.push({ pathname: '/photos/[id]', params: { id } })}
            />
          )}
        </>
      )}
    </View>
  );
}

/** Uploads waiting, paused (photos off on the server) or failed for good. */
export function UploadStatus() {
  const { colors } = useTheme();
  const photos = usePhotos();
  const s = useUploads();
  if (!photos || (s.pending === 0 && s.failed.length === 0)) return null;
  const waiting = `${s.pending} photo${s.pending === 1 ? '' : 's'}`;
  const status = s.paused
    ? `Photo uploads are paused: this server has progress photos switched off. ${waiting} waiting on this phone.`
    : s.pending > 0
      ? `${waiting} waiting to upload${s.uploading ? ' (uploading now)' : ''}.`
      : null;
  const failures = s.failed.map((f) => `Couldn’t upload a photo. ${f.error?.message ?? ''}`.trim());
  return (
    <Card>
      <View style={{ padding: space.l, gap: space.s }}>
        {status ? (
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>{status}</Text>
        ) : null}
        {failures.map((f, i) => (
          <Text key={i} style={[typography.footnote, { color: colors.danger }]}>
            {f}
          </Text>
        ))}
        {s.paused || s.failed.length > 0 ? (
          <View style={{ flexDirection: 'row', gap: space.m }}>
            <View style={{ flex: 1 }}>
              <Button title="Try again" tone="tonal" onPress={() => void photos.uploads.retryAll()} />
            </View>
            {s.failed.length > 0 ? (
              <View style={{ flex: 1 }}>
                <Button
                  title="Dismiss"
                  tone="tonal"
                  onPress={() => {
                    for (const f of s.failed) void photos.uploads.remove(f.sha256);
                  }}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </Card>
  );
}
