import { glass, layout, radius, space, typography } from '@macrotracker/design-tokens';
import { BlurView } from 'expo-blur';
import { type ReactNode, useEffect, useRef } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme';

/** A bottom sheet (glass, opaque under reduced transparency) over a dimmed screen. */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  tall,
  onDismiss,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Most of the screen (pickers, the finish summary). */
  tall?: boolean;
  /** iOS only: the sheet has finished closing. */
  onDismiss?: () => void;
}) {
  const { colors, scheme, reduceTransparency } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      {...(onDismiss ? { onDismiss } : {})}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.fill, { backgroundColor: glass.backdrop }]}
      >
        <Pressable accessibilityLabel="Close" style={styles.fill} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            tall ? styles.tall : null,
            { paddingBottom: insets.bottom + space.l, shadowColor: colors.glassShadow },
          ]}
        >
          {reduceTransparency ? (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.secondaryGroupedBackground }]} />
          ) : (
            <BlurView intensity={glass.nativeIntensity} tint={scheme} style={StyleSheet.absoluteFill}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.sheetTint }]} />
            </BlurView>
          )}
          <View style={[styles.grabber, { backgroundColor: colors.fill }]} />
          {title ? (
            <Text
              accessibilityRole="header"
              style={[typography.title, styles.title, { color: colors.label }]}
            >
              {title}
            </Text>
          ) : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface SheetAction {
  /** Tells actions apart when labels can repeat (two folders with one name); the label otherwise. */
  key?: string;
  label: string;
  onPress: () => void;
  tone?: 'danger';
  disabled?: boolean;
  /**
   * Runs once this sheet is gone, for an action that opens another sheet: iOS
   * can't present a modal while one is still dismissing.
   */
  afterClose?: boolean;
}

/** How long a dismissing sheet may take before an `afterClose` action runs anyway. */
const DISMISS_FALLBACK_MS = 700;

/** A list of actions in a sheet; picking one closes it. */
export function ActionSheet({
  visible,
  onClose,
  title,
  actions,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  actions: SheetAction[];
}) {
  const { colors } = useTheme();
  // An afterClose action waiting for the sheet to finish closing (iOS onDismiss).
  const pending = useRef<{ run: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const runPending = () => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    clearTimeout(p.timer);
    p.run();
  };
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current.timer);
    },
    [],
  );
  const pick = (a: SheetAction) => {
    if (a.afterClose && Platform.OS === 'ios') {
      // Android has no onDismiss and stacks modals fine; on iOS wait for it (with a fallback).
      pending.current = { run: a.onPress, timer: setTimeout(runPending, DISMISS_FALLBACK_MS) };
      onClose();
      return;
    }
    onClose();
    a.onPress();
  };
  return (
    <Sheet visible={visible} onClose={onClose} onDismiss={runPending} {...(title ? { title } : {})}>
      {actions.map((a) => (
        <Pressable
          key={a.key ?? a.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!a.disabled }}
          disabled={a.disabled}
          onPress={() => pick(a)}
          style={({ pressed }) => [styles.action, { opacity: a.disabled ? 0.4 : pressed ? 0.6 : 1 }]}
        >
          <Text style={[typography.body, { color: a.tone === 'danger' ? colors.danger : colors.label }]}>
            {a.label}
          </Text>
        </Pressable>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden',
    paddingTop: space.s,
    paddingHorizontal: space.l,
    shadowOpacity: 1,
    shadowRadius: 24,
    elevation: 12,
  },
  tall: { height: '88%' },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: radius.pill,
    marginBottom: space.m,
  },
  title: { marginBottom: space.m },
  action: {
    minHeight: layout.minTouch,
    justifyContent: 'center',
  },
});
