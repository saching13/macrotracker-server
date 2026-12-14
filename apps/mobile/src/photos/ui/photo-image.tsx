import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space, typography } from '@macrotracker/design-tokens';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { Orb } from '../../ui';
import type { ProgressPhotoRow } from '../../workout/types';
import type { ImageState } from '../cache';
import { POSE_LABEL } from '../photos';
import { usePhotoImage } from '../provider';

/** What stands in for an image that isn't on the phone (yet). */
export function ImagePlaceholder({ state, compact }: { state: ImageState; compact?: boolean }) {
  const { colors } = useTheme();
  if (state.kind === 'loading') return <Orb size={compact ? 24 : 48} />;
  const text =
    state.kind === 'not_uploaded'
      ? 'Not uploaded yet from the phone that took it.'
      : state.kind === 'unavailable'
        ? state.message
        : '';
  return (
    <View style={styles.placeholder}>
      <Ionicons name="image-outline" size={compact ? 20 : 32} color={colors.tertiaryLabel} />
      {compact ? null : (
        <Text style={[typography.footnote, { color: colors.secondaryLabel, textAlign: 'center' }]}>
          {text}
        </Text>
      )}
    </View>
  );
}

/** A square thumbnail in the grid (the whole image, cropped to fill). */
export function PhotoThumb({
  row,
  size,
  onPress,
  selected,
}: {
  row: ProgressPhotoRow;
  size: number;
  onPress: () => void;
  selected?: boolean;
}) {
  const { colors } = useTheme();
  const state = usePhotoImage(row);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${POSE_LABEL[row.pose]} photo, ${row.date}`}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.thumb,
        {
          width: size,
          height: size,
          backgroundColor: colors.fill,
          opacity: pressed ? 0.7 : 1,
          borderColor: selected ? colors.label : 'transparent',
        },
      ]}
    >
      {state.kind === 'local' ? (
        <Image source={{ uri: state.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : (
        <ImagePlaceholder state={state} compact />
      )}
      <View style={[styles.badge, { backgroundColor: colors.secondaryGroupedBackground }]}>
        <Text style={[typography.caption, { color: colors.label }]}>{POSE_LABEL[row.pose]}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  placeholder: { alignItems: 'center', justifyContent: 'center', gap: space.s, padding: space.m },
  thumb: {
    borderRadius: radius.control,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  badge: {
    position: 'absolute',
    left: space.xs,
    bottom: space.xs,
    paddingHorizontal: space.xs,
    borderRadius: radius.control / 2,
  },
});
