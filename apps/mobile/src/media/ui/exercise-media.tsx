import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space, typography } from '@macrotracker/design-tokens';
import { type ExerciseMedia, mediaCredits, mediaFrames, mediaThumbnail } from '@macrotracker/shared';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useReduceMotion, useTheme } from '../../theme';
import { Orb } from '../../ui';
import type { MediaState } from '../cache';
import { useMediaFile } from '../provider';

/** How long each frame of the start/end animation shows. */
export const FRAME_MS = 1000;

const ROLE_LABEL: Record<string, string> = { start: 'Start position', end: 'End position', demo: 'Demo' };

function Placeholder({ state, compact }: { state: MediaState; compact?: boolean }) {
  const { colors } = useTheme();
  if (state.kind === 'loading') return <Orb size={compact ? 16 : 40} />;
  return (
    <View style={styles.placeholder} accessibilityLabel="No picture">
      <Ionicons name="image-outline" size={compact ? 18 : 32} color={colors.tertiaryLabel} />
      {compact ? null : (
        <Text style={[typography.footnote, { color: colors.secondaryLabel, textAlign: 'center' }]}>
          {state.kind === 'missing'
            ? 'This server doesn’t have this picture.'
            : 'The picture shows once the phone is online.'}
        </Text>
      )}
    </View>
  );
}

/**
 * A demo picture: a still at once; a GIF at once, or after a tap under reduced
 * motion (a GIF can't be paused).
 */
function Demo({ media, title }: { media: ExerciseMedia; title: string }) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const [asked, setAsked] = useState(false);
  const show = media.kind !== 'gif' || !reduceMotion || asked;
  const state = useMediaFile(show ? media.sha256 : null);
  const ratio = media.width && media.height ? media.width / media.height : 3 / 2;
  if (!show) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setAsked(true)} style={styles.play}>
        <Ionicons name="play-circle-outline" size={18} color={colors.label} />
        <Text style={[typography.footnote, { color: colors.label }]}>Show the animated demo</Text>
      </Pressable>
    );
  }
  return (
    <View style={[styles.frame, { aspectRatio: ratio, backgroundColor: colors.fill }]}>
      {state.kind === 'local' ? (
        <Image
          accessibilityLabel={`${title}: demo`}
          testID="exercise-media-demo"
          source={{ uri: state.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
        />
      ) : (
        <Placeholder state={state} />
      )}
    </View>
  );
}

/** In place of a video, which the phone doesn't play yet. */
function VideoPlaceholder() {
  const { colors } = useTheme();
  return (
    <View style={[styles.frame, styles.placeholder, { backgroundColor: colors.fill }]}>
      <Ionicons name="videocam-outline" size={32} color={colors.tertiaryLabel} />
      <Text style={[typography.footnote, { color: colors.secondaryLabel, textAlign: 'center' }]}>
        This exercise has a video; the phone can’t play it yet.
      </Text>
    </View>
  );
}

/**
 * An exercise's pictures (start and end position): they alternate as a
 * two-frame animation, which starts by itself unless the system asks for
 * reduced motion, with a button to pause or play it. Paused, a tap shows the
 * other frame. A demo picture (still or GIF) shows below. Nothing at all when
 * the exercise has no media. Videos aren't played on the phone yet (a
 * placeholder says so). The credits name every listed file's source.
 */
export function ExerciseMediaView({ media, title }: { media: readonly ExerciseMedia[]; title: string }) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const frames = mediaFrames(media);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const playing = frames.length === 2 && (chosen ?? !reduceMotion);
  const [index, setIndex] = useState(0);
  // Both frames are fetched (and kept) at once, so the animation doesn't wait on the second.
  const a = useMediaFile(frames[0]?.sha256 ?? null);
  const b = useMediaFile(frames[1]?.sha256 ?? null);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % 2), FRAME_MS);
    return () => clearInterval(t);
  }, [playing]);

  if (media.length === 0) return null;
  const demo = media.find((m) => m.role === 'demo');
  const hasVideo = media.some((m) => m.kind === 'video');
  const credits = mediaCredits(media);
  const shown = frames.length === 2 ? index : 0;
  const frame = frames[shown];
  const state = shown === 0 ? a : b;
  const ratio = frame?.width && frame.height ? frame.width / frame.height : 3 / 2;

  return (
    <View style={{ gap: space.s }}>
      {frame ? (
        <Pressable
          accessibilityRole={frames.length === 2 ? 'button' : 'image'}
          accessibilityLabel={`${title}: ${ROLE_LABEL[frame.role] ?? frame.role}`}
          accessibilityHint={frames.length === 2 && !playing ? 'Shows the other position' : undefined}
          disabled={frames.length < 2 || playing}
          onPress={() => setIndex((i) => (i + 1) % 2)}
          style={[styles.frame, { aspectRatio: ratio, backgroundColor: colors.fill }]}
        >
          {state.kind === 'local' ? (
            <Image
              testID="exercise-media-image"
              source={{ uri: state.uri }}
              style={StyleSheet.absoluteFill}
              resizeMode="contain"
            />
          ) : (
            <Placeholder state={state} />
          )}
        </Pressable>
      ) : null}
      {frame && frames.length === 2 ? (
        <View style={styles.controls}>
          <Text style={[typography.footnote, { color: colors.secondaryLabel, flex: 1 }]}>
            {ROLE_LABEL[frame.role] ?? frame.role}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? 'Pause the animation' : 'Play the animation'}
            onPress={() => {
              setChosen(!playing);
              if (playing) setIndex(0);
            }}
            hitSlop={space.s}
            style={styles.play}
          >
            <Ionicons name={playing ? 'pause' : 'play'} size={18} color={colors.label} />
            <Text style={[typography.footnote, { color: colors.label }]}>{playing ? 'Pause' : 'Play'}</Text>
          </Pressable>
        </View>
      ) : null}
      {demo && demo.kind !== 'video' ? <Demo media={demo} title={title} /> : null}
      {hasVideo ? <VideoPlaceholder /> : null}
      <Text
        style={[typography.caption, { color: colors.tertiaryLabel }]}
      >{`Pictures: ${credits.join('; ')}`}</Text>
    </View>
  );
}

/** A small square of an exercise's first still picture, for lists; an icon when it has none (or only a GIF). */
export function ExerciseThumb({ media, size = 40 }: { media: readonly ExerciseMedia[]; size?: number }) {
  const { colors } = useTheme();
  const thumb = mediaThumbnail(media);
  const state = useMediaFile(thumb?.sha256 ?? null);
  return (
    <View
      accessible={false}
      style={[styles.thumb, { width: size, height: size, backgroundColor: colors.fill }]}
    >
      {thumb && state.kind === 'local' ? (
        <Image
          testID="exercise-thumb-image"
          source={{ uri: state.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
      ) : thumb ? (
        <Placeholder state={state} compact />
      ) : (
        <Ionicons name="barbell-outline" size={size / 2} color={colors.tertiaryLabel} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    borderRadius: radius.card,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 120,
  },
  placeholder: { alignItems: 'center', justifyContent: 'center', gap: space.s, padding: space.m },
  controls: { flexDirection: 'row', alignItems: 'center' },
  play: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 32 },
  thumb: {
    borderRadius: radius.control,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
