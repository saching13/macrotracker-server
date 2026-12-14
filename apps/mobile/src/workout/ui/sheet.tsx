import { glass, layout, radius, space, typography } from '@macrotracker/design-tokens';
import { BlurView } from 'expo-blur';
import type { ReactNode } from 'react';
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
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Most of the screen (pickers, the finish summary). */
  tall?: boolean;
}) {
  const { colors, scheme, reduceTransparency } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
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
  label: string;
  onPress: () => void;
  tone?: 'danger';
  disabled?: boolean;
}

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
  return (
    <Sheet visible={visible} onClose={onClose} {...(title ? { title } : {})}>
      {actions.map((a) => (
        <Pressable
          key={a.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!a.disabled }}
          disabled={a.disabled}
          onPress={() => {
            onClose();
            a.onPress();
          }}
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
