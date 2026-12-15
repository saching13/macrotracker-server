import { layout, radius, sectionHeaderLetterSpacing, space, typography } from '@macrotracker/design-tokens';
import { type ReactNode, useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReduceMotion, useTheme } from './theme';

/*
 * The content layer from DESIGN.md: solid grouped surfaces (cards) on the
 * grouped background. Glass is reserved for the tab bar and sheets.
 */

/** A scrolling page with a large title, clear of the floating tab bar. */
export function Screen({ title, children }: { title: string; children?: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={{
        paddingTop: insets.top + space.l,
        paddingHorizontal: space.l,
        paddingBottom: insets.bottom + layout.tabHeight + space.xl * 2,
      }}
    >
      <Text
        accessibilityRole="header"
        style={[typography.largeTitle, { color: colors.label, marginBottom: space.m }]}
      >
        {title}
      </Text>
      {children}
    </ScrollView>
  );
}

export function SectionHeader({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text
      style={[
        typography.footnote,
        styles.sectionHeader,
        { color: colors.secondaryLabel, letterSpacing: sectionHeaderLetterSpacing },
      ]}
    >
      {children.toUpperCase()}
    </Text>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.secondaryGroupedBackground }]}>{children}</View>
  );
}

export function Row({ label, detail, testID }: { label: string; detail?: string; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.row} testID={testID}>
      <Text style={[typography.body, { color: colors.label, flex: 1 }]} numberOfLines={1}>
        {label}
      </Text>
      {detail ? (
        <Text style={[typography.body, { color: colors.secondaryLabel }]} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

export function Body({ children, secondary }: { children: ReactNode; secondary?: boolean }) {
  const { colors } = useTheme();
  return (
    <Text style={[typography.body, { color: secondary ? colors.secondaryLabel : colors.label }]}>
      {children}
    </Text>
  );
}

export function Button({
  title,
  onPress,
  disabled,
  tone = 'filled',
  testID,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'filled' | 'tonal' | 'danger';
  /** For the Maestro flows (apps/mobile/.maestro). */
  testID?: string;
}) {
  const { colors } = useTheme();
  const bg = tone === 'filled' ? colors.label : tone === 'tonal' ? colors.fill : 'transparent';
  const fg =
    tone === 'filled' ? colors.secondaryGroupedBackground : tone === 'danger' ? colors.danger : colors.label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[typography.body, { color: fg, fontWeight: '600' }]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...input }: { label: string } & TextInputProps) {
  const { colors, scheme } = useTheme();
  return (
    <View style={{ marginTop: space.l }}>
      <Text style={[typography.body, { color: colors.label, fontWeight: '600', marginBottom: space.s }]}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        style={[typography.body, styles.input, { backgroundColor: colors.tertiaryFill, color: colors.label }]}
        {...input}
      />
    </View>
  );
}

/**
 * The thinking orb (loading): the four macro colors around a ring, turning.
 * Still under reduced motion.
 */
export function Orb({ size = 64 }: { size?: number }) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: size * 0.2,
        borderTopColor: colors.kcal,
        borderRightColor: colors.protein,
        borderBottomColor: colors.carb,
        borderLeftColor: colors.fat,
        transform: [{ rotate }],
      }}
    />
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    marginTop: space.xl,
    marginHorizontal: space.l,
    marginBottom: space.s,
  },
  card: {
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
  button: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.xl,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.l,
    borderRadius: radius.control,
  },
});
