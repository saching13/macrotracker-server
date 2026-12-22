import { AppText, useAppTheme } from '@macrotracker/native-ui';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import type { ProgressPhotoRow } from '../../workout/types';
import type { ImageState } from '../cache';
import { POSE_LABEL } from '../photos';
import { usePhotoImage } from '../provider';

/** Why an image isn't here; null while it loads, and once it is. */
export const whyMissing = (state: ImageState): string | null =>
  state.kind === 'not_uploaded'
    ? 'Not uploaded yet from the phone that took it.'
    : state.kind === 'unavailable'
      ? state.message
      : null;

/** What stands in for an image that isn't on the phone (yet). */
export function ImagePlaceholder({ state }: { state: ImageState }) {
  if (state.kind === 'loading') return <ActivityIndicator accessibilityLabel="Loading" />;
  return (
    <AppText variant="footnote" color="secondaryLabel" style={styles.placeholder}>
      {whyMissing(state)}
    </AppText>
  );
}

/** A square thumbnail with its pose (the image, cropped to fill). */
export function PhotoThumb({
  row,
  name,
  size,
  onPress,
  selected,
}: {
  row: ProgressPhotoRow;
  /** What a screen reader calls it (`photoNames`). */
  name: string;
  size: number;
  onPress: () => void;
  selected?: boolean;
}) {
  const { colors } = useAppTheme();
  const state = usePhotoImage(row);
  const missing =
    state.kind === 'not_uploaded'
      ? 'Not uploaded yet'
      : state.kind === 'unavailable'
        ? 'Not on this phone'
        : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={missing ? `${name}, ${missing.toLowerCase()}` : name}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.thumb,
        {
          width: size,
          height: size,
          backgroundColor: colors.fill,
          opacity: pressed ? 0.7 : 1,
          borderColor: selected ? colors.tint : 'transparent',
        },
      ]}
    >
      {state.kind === 'local' ? (
        <Image
          accessibilityIgnoresInvertColors
          source={{ uri: state.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
      ) : missing ? (
        <AppText
          variant="caption"
          color="secondaryLabel"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={styles.missing}
        >
          {missing}
        </AppText>
      ) : (
        <ActivityIndicator />
      )}
      <View style={[styles.badge, { backgroundColor: colors.secondaryGroupedBackground }]}>
        <AppText variant="caption" numberOfLines={1} adjustsFontSizeToFit>
          {POSE_LABEL[row.pose]}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  placeholder: { textAlign: 'center', padding: 12 },
  thumb: {
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
  },
  missing: { paddingHorizontal: 6 },
  badge: { position: 'absolute', left: 4, bottom: 4, maxWidth: '90%', paddingHorizontal: 6, borderRadius: 6 },
});
