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
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { FlatList, Image, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import type { ImageState } from '../cache';
import { shortDate } from '../dates';
import {
  PHOTO_POSES,
  POSE_LABEL,
  compareChoices,
  datesPair,
  frameSize,
  ordered,
  photoNames,
  posePairs,
  presetBefore,
  startPair,
} from '../photos';
import { usePhotoImage } from '../provider';
import type { PhotoRow } from '../types';
import { type Capture, SharePicture } from './compare-picture';
import { CompareSlider } from './compare-slider';
import { ImagePlaceholder, PhotoThumb, whyMissing } from './photo-image';

type Side = 'before' | 'after';
/** Null: the photo was deleted. */
type Pair = Record<Side, PhotoRow | null>;

const SIDE_LABEL: Record<Side, string> = { before: 'Before', after: 'After' };
const LAYOUTS = [
  { value: 'sides', label: 'Side by Side' },
  { value: 'slider', label: 'Slider' },
] as const;

/** A date to compare with, such as "Last Month". */
export interface ComparePreset {
  /** Different for each preset. */
  label: string;
  /** `YYYY-MM-DD`. */
  from: string;
  /** The one `changes` starts with when there aren't two photos to compare; the first when none says so. */
  initial?: boolean;
}

/** The two days compared, `YYYY-MM-DD`, the earlier first. */
export interface CompareDays {
  before: string;
  after: string;
}

/** Sharing needs both: `capture` is `capturePicture` from `./share`. */
type Sharing =
  | {
      /** Gets one picture of both photos with their dates: a temporary file, the app's to delete. */
      onShare: (uri: string) => void;
      capture: Capture;
      /** Lines to draw under the two photos. */
      pictureLines?: (days: CompareDays) => readonly string[];
      /** Deletes a picture that was ready only once the screen had closed: `onShare` doesn't get that one. */
      release?: (uri: string) => void;
    }
  | { onShare?: undefined; capture?: undefined; pictureLines?: undefined; release?: undefined };

export type CompareProps = Sharing & {
  /** The photo rows; null while they're read. */
  rows: readonly PhotoRow[] | null;
  /** The local date. */
  today: string;
  /** The ids to start with. */
  before?: string;
  after?: string;
  /** What to say under a photo's date, such as that day's body fat. */
  caption?: (row: PhotoRow) => string | null;
  /** A menu of dates: each picks the "before" photo of the "after" one's pose nearest to it. */
  presets?: readonly ComparePreset[];
  /** Asks for two dates, for "Choose Dates…" in that menu. Null when canceled. */
  chooseDates?: (now: CompareDays) => Promise<CompareDays | null>;
  /**
   * What else to say about the days of the two photos, under them. Without two
   * photos to compare (`photos` is false) it's about the days in the menu.
   */
  changes?: (days: CompareDays, photos: boolean) => ReactNode;
};

/**
 * Two photos side by side, or under a slider: the two asked for, else the
 * oldest and the newest of a pose. Whichever was taken first is "before".
 */
export function Compare({ rows, ...rest }: CompareProps) {
  // Other ids are another comparison.
  return rows ? <Pairs key={`${rest.before}:${rest.after}`} rows={rows} {...rest} /> : <Loading />;
}

function Pairs({
  rows,
  today,
  before,
  after,
  caption,
  presets,
  chooseDates,
  changes,
  ...sharing
}: CompareProps & {
  rows: readonly PhotoRow[];
}) {
  // Kept once the screen opens: a photo synced meanwhile doesn't change the pair.
  const [ids, setIds] = useState(() => startPair(rows, before, after));
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]['value']>('sides');
  const [tapped, setTapped] = useState<Side>('after');
  /** The preset last used, and the two photos it left. */
  const [used, setUsed] = useState<{ label: string; before: string; after: string } | null>(null);
  // Tried again: a new key asks for the images again.
  const [attempt, setAttempt] = useState(0);
  const names = useMemo(() => photoNames(rows, today), [rows, today]);
  const pairs = useMemo(() => posePairs(rows), [rows]);

  const now = startPair(rows, ids?.before, ids?.after);
  if (!now || rows.length < 2) {
    return (
      <Page>
        <Section>
          <ListRow title="Comparing takes two photos of the same pose. Add another to see them together." />
        </Section>
        {changes ? (
          <OnlyChanges today={today} presets={presets ?? []} chooseDates={chooseDates} changes={changes} />
        ) : null}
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

  const pick = (side: Side, row: PhotoRow) => {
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

  const dates = presets?.map(({ label, from }) => ({
    label,
    before: pair.after ? presetBefore(rows, pair.after, from) : null,
  }));
  const preset = used && used.before === pair.before?.id && used.after === pair.after?.id ? used.label : null;
  // The dates are for the pose shown, when it has two photos.
  const datesPose = [pair.after, pair.before].find((r) => pairs.some((x) => x.pose === r?.pose))?.pose;
  const days = pair.before && pair.after ? { before: pair.before.date, after: pair.after.date } : null;
  const askDates = async () => {
    const chosen = await chooseDates?.({
      before: pair.before?.date ?? today,
      after: pair.after?.date ?? today,
    });
    const next = chosen && datesPose ? datesPair(rows, datesPose, chosen) : null;
    if (next) setIds({ before: next.before.id, after: next.after.id });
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
        {dates?.length ? (
          <PickerRow
            title="Compare With"
            value={preset}
            valueLabel={preset === null && pair.before ? shortDate(pair.before.date, today) : undefined}
            choices={[
              ...dates.map((d) => ({ value: d.label, label: d.label, disabled: !d.before })),
              ...(chooseDates ? [{ value: CHOOSE, label: CHOOSE, disabled: !datesPose }] : []),
            ]}
            onChange={(label) => {
              if (label === CHOOSE) {
                void askDates();
                return;
              }
              const next = dates.find((d) => d.label === label)?.before;
              if (!next || !pair.after) return;
              const chosen = { before: next.id, after: pair.after.id };
              setIds(chosen);
              setUsed({ label, ...chosen });
            }}
          />
        ) : null}
      </Section>
      <Fragment key={attempt}>
        <Images
          // A new pair starts from its own images, with the divider in the middle again.
          key={`${pair.before?.id}:${pair.after?.id}`}
          pair={pair}
          sharing={sharing}
          onRetry={() => setAttempt((n) => n + 1)}
        >
          {(images) =>
            layout === 'sides' ? (
              <SideBySide
                pair={pair}
                images={images}
                names={names}
                caption={caption}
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
      {days ? changes?.(days, true) : null}
    </Page>
  );
}

const CHOOSE = 'Choose Dates…';

/** The menu of dates, and what changed between them, when there are no two photos to show. */
function OnlyChanges({
  today,
  presets,
  chooseDates,
  changes,
}: Pick<CompareProps, 'today' | 'chooseDates'> & Required<Pick<CompareProps, 'presets' | 'changes'>>) {
  const [label, setLabel] = useState(() => (presets.find((p) => p.initial) ?? presets[0])?.label ?? null);
  const [chosen, setChosen] = useState<CompareDays | null>(null);
  const preset = presets.find((p) => p.label === label);
  const days = chosen ?? { before: preset?.from ?? today, after: today };
  const askDates = async () => {
    const next = await chooseDates?.(days);
    if (next) setChosen(next);
  };
  return (
    <>
      <Section>
        <PickerRow
          title="Compare With"
          value={chosen ? null : label}
          valueLabel={
            chosen ? `${shortDate(days.before, today)} – ${shortDate(days.after, today)}` : undefined
          }
          choices={[...presets.map((p) => p.label), ...(chooseDates ? [CHOOSE] : [])].map((value) => ({
            value,
            label: value,
          }))}
          onChange={(value) => {
            if (value === CHOOSE) {
              void askDates();
              return;
            }
            setChosen(null);
            setLabel(value);
          }}
        />
      </Section>
      {changes(days, false)}
    </>
  );
}

/** Both sides' images, with a way to ask again for one that isn't here. */
function Images({
  pair,
  sharing,
  onRetry,
  children,
}: {
  pair: Pair;
  sharing: Sharing;
  onRetry: () => void;
  children: (images: Record<Side, ImageState>) => ReactNode;
}) {
  const images = { before: usePhotoImage(pair.before), after: usePhotoImage(pair.after) };
  const side = (which: Side) => {
    const row = pair[which];
    const image = images[which];
    return row && image.kind === 'local' ? { row, uri: image.uri } : null;
  };
  const [before, after] = [side('before'), side('after')];
  const { onShare, capture, release, pictureLines } = sharing;
  return (
    <View style={styles.images}>
      {onShare ? (
        <SharePicture
          sides={before && after ? [before, after] : null}
          lines={
            before && after ? (pictureLines?.({ before: before.row.date, after: after.row.date }) ?? []) : []
          }
          onShare={onShare}
          capture={capture}
          release={release}
        />
      ) : null}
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
  caption,
  today,
  active,
  onTap,
}: {
  pair: Pair;
  images: Record<Side, ImageState>;
  names: ReadonlyMap<string, string>;
  caption: CompareProps['caption'];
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
    const about = row ? caption?.(row) : null;
    const said = row
      ? [names.get(row.id), about, whyMissing(image)].filter(Boolean).join(', ')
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
          {about ? (
            <AppText variant="subheadline" color="secondaryLabel">
              {about}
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
    const slide = (row: PhotoRow, uri: string) => ({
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
  rows: readonly PhotoRow[];
  names: ReadonlyMap<string, string>;
  today: string;
  value: string | null;
  onPick: (row: PhotoRow) => void;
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
