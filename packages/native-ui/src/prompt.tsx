import { apple } from '@macrotracker/design-tokens';
import { type ReactNode, useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, StyleSheet, TextInput, View } from 'react-native';
import { AppButton } from './button.tsx';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

export interface TextPrompt {
  title: string;
  message?: string;
  placeholder?: string;
  initial?: string;
  /** The button that accepts what's typed. */
  action: string;
  /** `number-pad` for digits only. */
  keyboardType?: 'number-pad';
  /** Saving nothing is an answer, '' (to clear a note). Otherwise it counts as canceling. */
  allowBlank?: boolean;
}

const clean = (text: string | undefined, ask: TextPrompt) => text?.trim() || (ask.allowBlank ? '' : null);

/**
 * Asks for a short text, such as a name: the system's dialog on iOS, a small
 * one on Android, which has none. Resolves to the trimmed text, or null when
 * canceled or left blank
 * (see `allowBlank`). Render `element` somewhere in the screen.
 */
export function useTextPrompt(): {
  prompt: (ask: TextPrompt) => Promise<string | null>;
  element: ReactNode;
} {
  const [open, setOpen] = useState<(TextPrompt & { answer: (text: string | null) => void }) | null>(null);
  const prompt = useCallback(
    (ask: TextPrompt) =>
      new Promise<string | null>((resolve) => {
        if (Platform.OS !== 'ios') {
          setOpen({ ...ask, answer: resolve });
          return;
        }
        Alert.prompt(
          ask.title,
          ask.message,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
            { text: ask.action, isPreferred: true, onPress: (text?: string) => resolve(clean(text, ask)) },
          ],
          'plain-text',
          ask.initial,
          ask.keyboardType,
        );
      }),
    [],
  );
  const element = open ? (
    <PromptDialog
      ask={open}
      onDone={(text) => {
        open.answer(text);
        setOpen(null);
      }}
    />
  ) : null;
  return { prompt, element };
}

function PromptDialog({ ask, onDone }: { ask: TextPrompt; onDone: (text: string | null) => void }) {
  const { colors, scheme } = useAppTheme();
  const [text, setText] = useState(ask.initial ?? '');
  const save = () => onDone(clean(text, ask));
  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => onDone(null)}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <View
          accessibilityViewIsModal
          style={[styles.dialog, { backgroundColor: colors.secondaryGroupedBackground }]}
        >
          <AppText variant="headline">{ask.title}</AppText>
          {ask.message ? <AppText color="secondaryLabel">{ask.message}</AppText> : null}
          <TextInput
            accessibilityLabel={ask.title}
            autoFocus
            value={text}
            onChangeText={setText}
            onSubmitEditing={save}
            placeholder={ask.placeholder}
            placeholderTextColor={colors.tertiaryLabel}
            keyboardAppearance={scheme}
            keyboardType={ask.keyboardType}
            style={[apple.text.body, styles.field, { color: colors.label, borderColor: colors.separator }]}
          />
          <View style={styles.buttons}>
            <AppButton title="Cancel" kind="plain" onPress={() => onDone(null)} />
            <AppButton
              title={ask.action}
              kind="plain"
              disabled={!ask.allowBlank && !text.trim()}
              onPress={save}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.4)' },
  dialog: { borderRadius: apple.metrics.listRadius, padding: 20, gap: 12 },
  field: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, lineHeight: undefined },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end' },
});
