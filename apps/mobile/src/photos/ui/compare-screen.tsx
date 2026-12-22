import { apple } from '@macrotracker/design-tokens';
import {
  AppButton,
  AppText,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  Segmented,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { FlatList, Image, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { shortDate } from '../../history/feed';
import { formatValue, measurementsByDate } from '../../measures/measures';
import { type LiveSnapshot, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { type ProgressPhotoRow, moduleOn } from '../../workout/types';
import type { ImageState } from '../cache';
import {
  PHOTO_POSES,
  POSE_LABEL,
  compareChoices,
  frameSize,
  ordered,
  photoNames,
  posePairs,
  startPair,
} from '../photos';
import { usePhotoImage } from '../provider';
import { CompareSlider } from './compare-slider';
import { ImagePlaceholder, PhotoThumb, whyMissing } from './photo-image';

type Side = 'before' | 'after';
/** Null: the photo was deleted. */
type Pair = Record<Side, ProgressPhotoRow | null>;

const SIDE_LABEL: Record<Side, string> = { before: 'Before', after: 'After' };
const LAYOUTS = [
  { value: 'sides', label: 'Side by Side' },
  { value: 'slider', label: 'Slider' },
] as const;

/**
 * Two photos side by side, or under a slider: the two asked for, else the
 * oldest and the newest of a pose. Whichever was taken first is "before".
 */
export function CompareScreen({ before, after }: { before?: string; after?: string }) {
  const { snap } = useLiveWorkout();
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Compare',
          // Dragging the slider right would go back; a swipe from the edge still does.
          fullScreenGestureEnabled: false,
        }}
      />
      {snap?.loaded ? (
        <Compare key={`${before}:${after}`} snap={snap} before={before} after={after} />
      ) : (
        <Loading />
      )}
    </>
  );
}

function Compare({ snap, before, after }: { snap: LiveSnapshot; before?: string; after?: string }) {
  const rows = snap.photos;
  const today = localDateOf(Date.now());
  // Kept once the screen opens: a photo synced meanwhile doesn't change the pair.
  const [ids, setIds] = useState(() => startPair(rows, before, after));
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]['value']>('sides');
  const [tapped, setTapped] = useState<Side>('after');
  // Tried again: a new key asks for the images again.
  const [attempt, setAttempt] = useState(0);
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const pairs = useMemo(() => posePairs(rows), [rows]);
  const { measurements, stamps, prefs } = snap;
  const bodyFat = useMemo(() => {
    if (!moduleOn(prefs, 'body')) return new Map<string, string>();
    return new Map(
      measurementsByDate(measurements, stamps.fit_body_measurements).flatMap((m) =>
        m.bf_percent === null
          ? []
          : [[m.date, `${formatValue('percent', m.bf_percent, prefs)} body fat`] as const],
      ),
    );
  }, [measurements, stamps, prefs]);

  const now = startPair(rows, ids?.before, ids?.after);
  if (!now || rows.length < 2) {
    return (
      <Page>
        <Section>
          <ListRow title="Comparing takes two photos of the same pose. Add another to see them together." />
        </Section>
      </Page>
    );
  }
  const found: Pair = {
    before: rows.find((r) => r.id === now.before) ?? null,
    after: rows.find((r) => r.id === now.after) ?? null,
  };
  const pair: Pair = found.before && found.after ? ordered(found.before, found.after) : found;
  // A deleted photo's side is the one to fill.
  const active: Side = !pair.before ? 'before' : !pair.after ? 'after' : tapped;
  const other = (side: Side) => pair[side === 'before' ? 'after' : 'before'];

  const pick = (side: Side, row: ProgressPhotoRow) => {
    const rest = other(side);
    if (!rest) {
      setIds({ ...now, [side]: row.id });
      return;
    }
    const next = side === 'before' ? ordered(row, rest) : ordered(rest, row);
    setIds({ before: next.before.id, after: next.after.id });
    // Changing a photo's side keeps it the one being changed.
    setTapped(next.before.id === row.id ? 'before' : 'after');
  };
  const chooser = (side: Side) => {
    const rest = other(side);
    const row = pair[side];
    const pose = rest?.pose ?? row?.pose ?? 'front';
    return (
      <Chooser
        title={
          row
            ? `${SIDE_LABEL[side]} · ${POSE_LABEL[row.pose]}, ${shortDate(row.date, today)}`
            : SIDE_LABEL[side]
        }
        rows={compareChoices(rows, pose).filter((r) => r.id !== rest?.id)}
        names={names}
        today={today}
        value={row?.id ?? null}
        onPick={(r) => pick(side, r)}
      />
    );
  };

  const poses = [...new Set([pair.before, pair.after].flatMap((r) => (r ? [r.pose] : [])))];
  return (
    <Page>
      <Segmented name="Layout" options={LAYOUTS} value={layout} onChange={setLayout} />
      <Section>
        <PickerRow
          title="Pose"
          value={poses.length === 1 ? poses[0]! : null}
          valueLabel={poses.length === 1 ? undefined : poses.map((x) => POSE_LABEL[x]).join(' and ')}
          choices={PHOTO_POSES.map((value) => ({
            value,
            label: POSE_LABEL[value],
            disabled: !pairs.some((x) => x.pose === value),
          }))}
          onChange={(pose) => {
            const next = pairs.find((x) => x.pose === pose);
            if (next) setIds({ before: next.before.id, after: next.after.id });
          }}
        />
      </Section>
      <Fragment key={attempt}>
        <Images
          // A new pair starts from its own images, with the divider in the middle again.
          key={`${pair.before?.id}:${pair.after?.id}`}
          pair={pair}
          onRetry={() => setAttempt((n) => n + 1)}
        >
          {(images) =>
            layout === 'sides' ? (
              <SideBySide
                pair={pair}
                images={images}
                names={names}
                bodyFat={bodyFat}
                today={today}
                active={active}
                onTap={setTapped}
              />
            ) : (
              <Slider pair={pair} images={images} today={today} />
            )
          }
        </Images>
        {layout === 'sides' ? (
          chooser(active)
        ) : (
          <>
            {chooser('before')}
            {chooser('after')}
          </>
        )}
      </Fragment>
    </Page>
  );
}

/** Both sides' images, with a way to ask again for one that isn't here. */
function Images({
  pair,
  onRetry,
  children,
}: {
  pair: Pair;
  onRetry: () => void;
  children: (images: Record<Side, ImageState>) => ReactNode;
}) {
  const images = { before: usePhotoImage(pair.before), after: usePhotoImage(pair.after) };
  return (
    <View style={styles.images}>
      {children(images)}
      {whyMissing(images.before) || whyMissing(images.after) ? (
        <AppButton title="Try Again" kind="tinted" onPress={onRetry} />
      ) : null}
    </View>
  );
}

function SideBySide({
  pair,
  images,
  names,
  bodyFat,
  today,
  active,
  onTap,
}: {
  pair: Pair;
  images: Record<Side, ImageState>;
  names: ReadonlyMap<string, string>;
  /** "18.5% body fat" by date. */
  bodyFat: ReadonlyMap<string, string>;
  today: string;
  active: Side;
  onTap: (side: Side) => void;
}) {
  const { colors } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const stacked = useLargeText();
  const w = stacked ? width - margin * 2 : (width - margin * 2 - GAP) / 2;
  // One height for both, whatever their shapes: each is shown whole in it.
  const tall = Math.max(
    ...[pair.before, pair.after].map((r) => (r ? frameSize(r, w, height * 0.6).height : 0)),
  );
  const side = (which: Side) => {
    const row = pair[which];
    const image = images[which];
    const on = which === active;
    const fat = row ? bodyFat.get(row.date) : undefined;
    const said = row
      ? [names.get(row.id), fat, whyMissing(image)].filter(Boolean).join(', ')
      : 'This photo was deleted';
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${SIDE_LABEL[which]}: ${said}`}
        accessibilityHint="Then choose a photo below to change it"
        accessibilityState={{ selected: on }}
        onPress={() => onTap(which)}
        style={{ width: w }}
      >
        <View
          testID="compare-frame"
          style={[
            styles.frame,
            { minHeight: tall, backgroundColor: colors.fill, borderColor: on ? colors.tint : 'transparent' },
          ]}
        >
          {!row ? (
            <AppText variant="footnote" color="secondaryLabel" style={styles.message}>
              This photo was deleted. Choose another below.
            </AppText>
          ) : image.kind === 'local' ? (
            <Image
              testID="compare-image"
              accessibilityIgnoresInvertColors
              source={{ uri: image.uri }}
              style={StyleSheet.absoluteFill}
              resizeMode="contain"
            />
          ) : (
            <ImagePlaceholder state={image} />
          )}
        </View>
        <View style={styles.caption}>
          <AppText variant="footnote" color={on ? 'tintText' : 'secondaryLabel'}>
            {SIDE_LABEL[which]}
          </AppText>
          {row ? <AppText variant="headline">{shortDate(row.date, today)}</AppText> : null}
          {fat ? (
            <AppText variant="subheadline" color="secondaryLabel">
              {fat}
            </AppText>
          ) : null}
        </View>
      </Pressable>
    );
  };
  return (
    <View testID="compare-sides" style={[styles.sides, { flexDirection: stacked ? 'column' : 'row' }]}>
      {side('before')}
      {side('after')}
    </View>
  );
}

function Slider({
  pair: { before, after },
  images,
  today,
}: {
  pair: Pair;
  images: Record<Side, ImageState>;
  today: string;
}) {
  const { colors } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const w = width - margin * 2;
  const maxHeight = height * 0.6;
  if (before && after && images.before.kind === 'local' && images.after.kind === 'local') {
    const slide = (row: ProgressPhotoRow, uri: string) => ({
      uri,
      width: row.width,
      height: row.height,
      label: shortDate(row.date, today),
    });
    return (
      <CompareSlider
        before={slide(before, images.before.uri)}
        after={slide(after, images.after.uri)}
        width={w}
        maxHeight={maxHeight}
      />
    );
  }
  const shape = before ?? after;
  return (
    <View
      style={[
        styles.frame,
        styles.still,
        { minHeight: shape ? frameSize(shape, w, maxHeight).height : 0, backgroundColor: colors.fill },
      ]}
    >
      {before && after ? (
        <ImagePlaceholder state={images.before.kind !== 'local' ? images.before : images.after} />
      ) : (
        <AppText variant="footnote" color="secondaryLabel" style={styles.message}>
          One of these photos was deleted. Choose another below.
        </AppText>
      )}
    </View>
  );
}

/** A row of photos to change one side to: the other side's pose first. */
function Chooser({
  title,
  rows,
  names,
  today,
  value,
  onPick,
}: {
  title: string;
  rows: readonly ProgressPhotoRow[];
  names: ReadonlyMap<string, string>;
  today: string;
  value: string | null;
  onPick: (row: ProgressPhotoRow) => void;
}) {
  const size = useLargeText() ? 144 : 88;
  return (
    <View>
      <AppText variant="headline" color="secondaryLabel" accessibilityRole="header" style={styles.title}>
        {title}
      </AppText>
      <FlatList
        horizontal
        data={rows}
        keyExtractor={(r) => r.id}
        extraData={value}
        showsHorizontalScrollIndicator={false}
        style={styles.strip}
        contentContainerStyle={styles.thumbs}
        renderItem={({ item }) => (
          <View style={{ width: size }}>
            <PhotoThumb
              row={item}
              name={names.get(item.id) ?? 'Photo'}
              size={size}
              selected={item.id === value}
              onPress={() => onPick(item)}
            />
            {/* The thumbnail's label says it. */}
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <AppText variant="caption" color="secondaryLabel" style={styles.date}>
                {shortDate(item.date, today)}
              </AppText>
            </View>
          </View>
        )}
      />
    </View>
  );
}

const GAP = 8;
const { margin } = apple.metrics;
const styles = StyleSheet.create({
  images: { gap: 16 },
  sides: { gap: GAP },
  frame: {
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: 3,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  still: { borderColor: 'transparent' },
  message: { textAlign: 'center', padding: 12 },
  caption: { paddingTop: 8, paddingHorizontal: 4 },
  title: { paddingBottom: 7 },
  // To the screen's edges, past the page's margins.
  strip: { marginHorizontal: -margin },
  thumbs: { paddingHorizontal: margin, gap: GAP },
  date: { textAlign: 'center', paddingTop: 4 },
});
