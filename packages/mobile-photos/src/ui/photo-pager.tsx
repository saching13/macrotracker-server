import { apple } from '@macrotracker/design-tokens';
import { AppButton, AppText, Icon, type IconName, ZoomView, useAppTheme } from '@macrotracker/native-ui';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Image,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { frameSize } from '../photos';
import { usePhotoImage } from '../provider';
import type { PhotoRow } from '../types';
import { ImagePlaceholder, whyMissing } from './photo-image';

/**
 * Photos side by side, each as wide as the screen: swipe or use the buttons to
 * go to the next, pinch or double tap to zoom. Only the one shown and those
 * beside it are there, so no other image is loaded.
 */
export function PhotoPager({
  photos,
  index,
  names,
  locked,
  onChange,
}: {
  photos: readonly PhotoRow[];
  index: number;
  names: ReadonlyMap<string, string>;
  /** Stay on the one shown. */
  locked: boolean;
  onChange: (id: string) => void;
}) {
  const { colors } = useAppTheme();
  const { width, height: screen } = useWindowDimensions();
  // One height for all, so that the page doesn't jump while swiping.
  const height = Math.max(...photos.map((p) => frameSize(p, width, screen * 0.7).height));
  const view = useRef<ScrollViewInstance>(null);
  const [start] = useState({ x: index * width, y: 0 });
  /** Where it's scrolled to; `by` a finger, or by itself on the way to a page. */
  const at = useRef({ index, width, by: 'itself' as 'finger' | 'itself' });
  const nameOf = (p: PhotoRow | undefined) => (p && names.get(p.id)) ?? 'Photo';

  // Another photo came before this one, or the screen turned: stay on it.
  useEffect(() => {
    if (at.current.index === index && at.current.width === width) return;
    at.current = { index, width, by: 'itself' };
    view.current?.scrollTo({ x: index * width, animated: false });
  }, [index, width]);

  const go = (to: number) => {
    const next = photos[to];
    if (!next) return;
    at.current = { index: to, width, by: 'itself' };
    view.current?.scrollTo({ x: to * width, animated: true });
    AccessibilityInfo.announceForAccessibility(nameOf(next));
    onChange(next.id);
  };
  const scrolled = (x: number) => {
    const to = Math.min(photos.length - 1, Math.max(0, Math.round(x / width)));
    if (at.current.by !== 'finger' || to === at.current.index) return;
    at.current.index = to;
    onChange(photos[to]!.id);
  };

  return (
    <View style={styles.pager}>
      <ScrollView
        ref={view}
        testID="photo-pager"
        horizontal
        pagingEnabled
        scrollEnabled={!locked}
        contentOffset={start}
        style={{ height, backgroundColor: colors.fill }}
        contentContainerStyle={{ width: photos.length * width }}
        contentInsetAdjustmentBehavior="never"
        showsHorizontalScrollIndicator={false}
        scrollsToTop={false}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => (at.current.by = 'finger')}
        onScroll={(e) => scrolled(e.nativeEvent.contentOffset.x)}
      >
        {photos.slice(Math.max(0, index - 1), index + 2).map((row) => {
          const i = photos.indexOf(row);
          return (
            <View
              key={row.id}
              style={[styles.page, { left: i * width, width, height }]}
              accessibilityElementsHidden={i !== index}
              importantForAccessibility={i === index ? 'auto' : 'no-hide-descendants'}
            >
              <PhotoPage row={row} name={nameOf(row)} shown={i === index} width={width} height={height} />
            </View>
          );
        })}
      </ScrollView>
      {photos.length > 1 ? (
        <View style={styles.steps}>
          <Step
            icon="previous"
            label="Previous Photo"
            disabled={locked || index === 0}
            onPress={() => go(index - 1)}
          />
          <AppText variant="footnote" color="secondaryLabel">
            {`${index + 1} of ${photos.length}`}
          </AppText>
          <Step
            icon="chevron"
            label="Next Photo"
            disabled={locked || index === photos.length - 1}
            onPress={() => go(index + 1)}
          />
        </View>
      ) : null}
    </View>
  );
}

function Step({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.step, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} color={colors.tint} />
    </Pressable>
  );
}

interface PageProps {
  row: PhotoRow;
  name: string;
  shown: boolean;
  width: number;
  height: number;
}

function PhotoPage(p: PageProps) {
  // Tried again: a new key asks for the image again.
  const [attempt, setAttempt] = useState(0);
  return <PageImage key={attempt} {...p} onRetry={() => setAttempt((n) => n + 1)} />;
}

function PageImage({ row, name, shown, width, height, onRetry }: PageProps & { onRetry: () => void }) {
  const image = usePhotoImage(row, { verify: shown });
  if (image.kind !== 'local') {
    return (
      <>
        <ImagePlaceholder state={image} />
        {whyMissing(image) ? <AppButton title="Try Again" kind="plain" onPress={onRetry} /> : null}
      </>
    );
  }
  return (
    <ZoomView width={width} height={height} active={shown} testID={shown ? 'photo-zoom' : undefined}>
      <Image
        accessible
        accessibilityRole="image"
        accessibilityIgnoresInvertColors
        accessibilityLabel={name}
        source={{ uri: image.uri }}
        style={frameSize(row, width, height)}
        resizeMode="contain"
      />
    </ZoomView>
  );
}

const { margin, minTouch } = apple.metrics;
const styles = StyleSheet.create({
  // To the screen's edges, past the page's margins.
  pager: { marginHorizontal: -margin, marginTop: -margin },
  page: { position: 'absolute', top: 0, alignItems: 'center', justifyContent: 'center' },
  steps: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingTop: 4 },
  step: { minWidth: minTouch, minHeight: minTouch, alignItems: 'center', justifyContent: 'center' },
});
