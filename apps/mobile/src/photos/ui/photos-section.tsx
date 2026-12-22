import { space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { dayLabel } from '../../routines/planned';
import { FilterChips } from '../../stats/ui/charts';
import { useTheme } from '../../theme';
import { Body, Button, Card } from '../../ui';
import type { ProgressPhotoRow } from '../../workout/types';
import { type PickResult, pickPhoto } from '../device';
import { PHOTO_POSES, type PhotoDay, type PhotoPose, photoDays, photoNames } from '../photos';
import { usePhotos, useUploads } from '../provider';
import { PhotoThumb } from './photo-image';

/**
 * Not used once Measures drops its Photos tab: `PhotosScreen` replaces it.
 *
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
    if (r.kind === 'canceled') return;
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
            <Grid
              rows={rows}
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

function Grid({
  rows,
  days,
  today,
  onOpen,
}: {
  rows: readonly ProgressPhotoRow[];
  days: readonly PhotoDay[];
  today: string;
  onOpen: (id: string) => void;
}) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const names = photoNames(rows, today);
  const size = Math.max(64, Math.floor((width - space.l * 2 - space.s * 2) / 3));
  return (
    <View style={{ gap: space.l }}>
      {days.map((d) => (
        <View key={d.date} style={{ gap: space.s }}>
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
            {dayLabel(d.date, today)}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            {d.photos.map((p) => (
              <PhotoThumb
                key={p.id}
                row={p}
                name={names.get(p.id)!}
                size={size}
                onPress={() => onOpen(p.id)}
              />
            ))}
          </View>
        </View>
      ))}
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
