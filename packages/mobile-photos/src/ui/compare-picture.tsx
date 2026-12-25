import { HeaderActions, notify } from '@macrotracker/native-ui';
import { type ComponentRef, type RefObject, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { shortDate } from '../dates';
import { frameSize } from '../photos';
import type { PhotoRow } from '../types';

/** Draws a view into an image file and returns its `file://` URI (`./share` has the phone's). */
export type Capture = (view: RefObject<ComponentRef<typeof View> | null>) => Promise<string>;

/** One of the two photos, with its image on this phone. */
export interface PictureSide {
  row: PhotoRow;
  uri: string;
}

/**
 * The Share button. It draws the two photos out of sight, and once both
 * images are there, hands over one picture of them.
 */
export function SharePicture({
  sides,
  lines,
  capture,
  onShare,
  release,
}: {
  /** Null until both images are on the phone. */
  sides: readonly [PictureSide, PictureSide] | null;
  /** Under both photos. */
  lines: readonly string[];
  capture: Capture;
  onShare: (uri: string) => void;
  release?: (uri: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const view = useRef<ComponentRef<typeof View>>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const failed = () => {
    if (!open.current) return;
    setBusy(false);
    // The error may name the file: it isn't shown.
    notify('Couldn’t Make the Picture');
  };
  const draw = async () => {
    let uri: string;
    try {
      uri = await capture(view);
    } catch {
      failed();
      return;
    }
    if (!open.current) {
      release?.(uri);
      return;
    }
    setBusy(false);
    onShare(uri);
  };

  return (
    <>
      <HeaderActions actions={[{ label: 'Share', disabled: busy || !sides, onPress: () => setBusy(true) }]} />
      {busy && sides ? (
        <Picture view={view} sides={sides} lines={lines} onReady={() => void draw()} onFailed={failed} />
      ) : null}
    </>
  );
}

/** Both photos whole beside each other, each with its date. Its size and colors don't follow the phone's settings. */
function Picture({
  view,
  sides,
  lines,
  onReady,
  onFailed,
}: {
  view: RefObject<ComponentRef<typeof View> | null>;
  sides: readonly [PictureSide, PictureSide];
  lines: readonly string[];
  onReady: () => void;
  onFailed: () => void;
}) {
  const drawn = useRef(new Set<number>());
  const height = Math.max(...sides.map((s) => frameSize(s.row, SIDE, SIDE * 2).height));
  const loaded = (i: number) => {
    if (drawn.current.has(i)) return;
    drawn.current.add(i);
    if (drawn.current.size === sides.length) onReady();
  };
  return (
    <View
      ref={view}
      testID="compare-picture"
      // Android leaves out views that only lay out their children.
      collapsable={false}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.picture}
    >
      <View style={styles.sides}>
        {sides.map(({ row, uri }, i) => (
          <View key={row.id} style={styles.side}>
            <Image
              testID="picture-image"
              accessibilityIgnoresInvertColors
              source={{ uri }}
              style={{ width: SIDE, height }}
              resizeMode="contain"
              // Android would still be fading it in.
              fadeDuration={0}
              onLoad={() => loaded(i)}
              onError={onFailed}
            />
            <Text allowFontScaling={false} style={styles.date}>
              {shortDate(row.date)}
            </Text>
          </View>
        ))}
      </View>
      {lines.map((line) => (
        <Text
          key={line}
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={styles.lineText}
        >
          {line}
        </Text>
      ))}
    </View>
  );
}

/** Points: three pixels each on most phones. */
const SIDE = 240;
const styles = StyleSheet.create({
  // Beside the screen: it has to be laid out to be drawn.
  picture: {
    position: 'absolute',
    top: 0,
    left: -10_000,
    padding: 4,
    backgroundColor: '#ffffff',
  },
  sides: { flexDirection: 'row', gap: 4 },
  side: { width: SIDE },
  // Heights of whole points, which text alone doesn't have: a picture that ends partway through a pixel gets a black line there as a JPEG.
  date: {
    height: 38,
    padding: 8,
    textAlign: 'center',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: '#000000',
  },
  lineText: {
    width: SIDE * 2 + 4,
    height: 28,
    paddingHorizontal: 8,
    textAlign: 'center',
    fontSize: 15,
    lineHeight: 20,
    color: '#000000',
  },
});
