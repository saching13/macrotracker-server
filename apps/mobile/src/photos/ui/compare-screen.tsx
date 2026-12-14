import { space, typography } from '@macrotracker/design-tokens';
import { useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body } from '../../ui';
import { useLiveWorkout } from '../../workout/provider';
import type { ProgressPhotoRow } from '../../workout/types';
import { POSE_LABEL, compareChoices, frameSize, ordered } from '../photos';
import { usePhotoImage } from '../provider';
import { CompareSlider } from './compare-slider';
import { ImagePlaceholder, PhotoThumb } from './photo-image';

/**
 * Before and after: a slider between two photos (by default the oldest and
 * the newest of the same pose), and a row of photos under each side to
 * compare others (the same pose first). Whichever of the two was taken first
 * is "before".
 */
export function CompareScreen({ before, after }: { before: string; after: string }) {
  const { snap } = useLiveWorkout();
  const [ids, setIds] = useState({ before, after });
  if (!snap?.loaded) return <Loading title="Compare" />;
  const first = snap.photos.find((p) => p.id === ids.before);
  const second = snap.photos.find((p) => p.id === ids.after);
  if (!first || !second) {
    return (
      <StackPage title="Compare">
        <Body secondary>One of these photos was deleted.</Body>
      </StackPage>
    );
  }
  const { before: b, after: a } = ordered(first, second);
  return (
    <StackPage title="Compare">
      <Slider before={b} after={a} />
      <Chooser
        title="Before"
        rows={compareChoices(snap.photos, b.pose)}
        value={b.id}
        onPick={(id) => setIds({ before: id, after: a.id })}
      />
      <Chooser
        title="After"
        rows={compareChoices(snap.photos, a.pose)}
        value={a.id}
        onPick={(id) => setIds({ before: b.id, after: id })}
      />
    </StackPage>
  );
}

const label = (r: ProgressPhotoRow) => `${POSE_LABEL[r.pose]}, ${r.date}`;

function Slider({ before, after }: { before: ProgressPhotoRow; after: ProgressPhotoRow }) {
  const { width, height } = useWindowDimensions();
  const b = usePhotoImage(before);
  const a = usePhotoImage(after);
  const w = width - space.l * 2;
  if (b.kind !== 'local' || a.kind !== 'local') {
    const missing = b.kind !== 'local' ? b : a;
    const f = frameSize(before, w, height * 0.6);
    return (
      <View style={{ width: f.width, height: f.height, alignSelf: 'center', justifyContent: 'center' }}>
        <ImagePlaceholder state={missing} />
      </View>
    );
  }
  return (
    <CompareSlider
      // A new pair starts with the divider in the middle again.
      key={`${before.id}:${after.id}`}
      before={{ uri: b.uri, width: before.width, height: before.height, label: before.date }}
      after={{ uri: a.uri, width: after.width, height: after.height, label: after.date }}
      width={w}
      maxHeight={height * 0.6}
    />
  );
}

function Chooser({
  title,
  rows,
  value,
  onPick,
}: {
  title: string;
  rows: readonly ProgressPhotoRow[];
  value: string;
  onPick: (id: string) => void;
}) {
  const { colors } = useTheme();
  const current = rows.find((r) => r.id === value);
  return (
    <View style={{ marginTop: space.l, gap: space.s }}>
      <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
        {title.toUpperCase()}
        {current ? ` · ${label(current)}` : ''}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
        {rows.map((r) => (
          <PhotoThumb key={r.id} row={r} size={72} selected={r.id === value} onPress={() => onPick(r.id)} />
        ))}
      </ScrollView>
    </View>
  );
}
