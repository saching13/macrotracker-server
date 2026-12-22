import { apple } from '@macrotracker/design-tokens';
import { useAppTheme } from '@macrotracker/native-ui';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, type TextInputProps, type ViewProps } from 'react-native';
import { MAX_TEXT_SCALE } from './set-columns';

/**
 * The cells of one row, so a button in the row (✓) can commit what's being
 * typed first: with the keyboard open a tap on ✓ arrives before (or without)
 * the field's blur.
 */
export type PendingEdits = Set<() => void>;

/** Commits every cell of the row that has typed text not committed yet. */
export function flushEdits(edits: PendingEdits) {
  for (const flush of [...edits]) flush();
}

/**
 * The fields of a whole screen (an editor), so its Save can commit what's
 * being typed first: with the keyboard open (`keyboardShouldPersistTaps`)
 * Save arrives before, or without, the field's blur. Every NumberCell joins
 * it, and so does any blur-committed text field (`usePendingEdit`).
 */
export const ScreenEdits = createContext<PendingEdits | null>(null);

/**
 * Registers a field's commit with its row (`row`, when given) and with the
 * screen's registry, for as long as the field is mounted. `commit` may change
 * every render: the latest one runs.
 */
export function usePendingEdit(commit: () => void, row?: PendingEdits) {
  const screen = useContext(ScreenEdits);
  const latest = useRef(commit);
  latest.current = commit;
  const flush = useCallback(() => latest.current(), []);
  useEffect(() => {
    row?.add(flush);
    screen?.add(flush);
    return () => {
      row?.delete(flush);
      screen?.delete(flush);
    };
  }, [row, screen, flush]);
}

/**
 * An editor's fields: `edits` for `ScreenEdits`, `flush` to commit what's
 * being typed, and `typing`, true while a field holds text that may not be in
 * the draft yet, so closing the editor by a swipe asks too. Spread `watch` on
 * the view around the fields.
 */
export function useEditorFields() {
  const edits = useRef<PendingEdits>(new Set()).current;
  const [typing, setTyping] = useState(false);
  // A field's events reach the views around it; View's own types leave `onChange` out.
  const watch = { onChange: () => setTyping(true), onBlur: () => setTyping(false) } as ViewProps;
  const flush = () => {
    flushEdits(edits);
    setTyping(false);
  };
  return { edits, typing, watch, flush };
}

/**
 * A compact number field for a set row: a plain number with a thin outline
 * while it's still to fill in, blue while typing, none once the set is done. It keeps what's typed while editing
 * and commits on blur, return, or when the row flushes it (`edits`), so a
 * half-typed "82." never reaches the database; the shown text follows the
 * stored value otherwise. `onCommit` returns false for text that isn't a valid
 * value (a typo): the cell then shows the stored value again.
 */
export function NumberCell({
  value,
  placeholder,
  onCommit,
  label,
  width = 56,
  textScale = MAX_TEXT_SCALE,
  done,
  edits,
  keyboardType = 'decimal-pad',
  ...rest
}: {
  /** The stored value, formatted ('' when empty). */
  value: string;
  placeholder?: string;
  onCommit: (text: string) => boolean | void;
  label: string;
  width?: number;
  textScale?: number;
  done?: boolean;
  edits?: PendingEdits;
} & Pick<TextInputProps, 'keyboardType' | 'testID'>) {
  const { colors, scheme } = useAppTheme();
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  // What's typed and not committed yet (refs: a flush can come before a re-render).
  const typed = useRef<string | null>(null);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);

  const commit = () => {
    const t = typed.current;
    typed.current = null;
    if (t === null || t === value) return;
    if (onCommit(t) === false) setText(value);
  };
  usePendingEdit(commit, edits);

  const end = () => {
    setEditing(false);
    commit();
  };
  return (
    <TextInput
      accessibilityLabel={label}
      value={text}
      placeholder={placeholder}
      placeholderTextColor={colors.tertiaryLabel}
      keyboardType={keyboardType}
      keyboardAppearance={scheme}
      selectTextOnFocus
      maxFontSizeMultiplier={textScale}
      hitSlop={{ top: 4, bottom: 4 }}
      returnKeyType="done"
      onFocus={() => setEditing(true)}
      onChangeText={(t) => {
        typed.current = t;
        setText(t);
      }}
      onBlur={end}
      onSubmitEditing={end}
      style={[
        apple.text.body,
        styles.cell,
        {
          width,
          color: done || editing ? colors.label : colors.secondaryLabel,
          borderColor: editing ? colors.tint : done ? 'transparent' : colors.separator,
        },
      ]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  cell: {
    // Rows are 44 points high; `hitSlop` makes the whole height tappable.
    height: 36,
    paddingHorizontal: 2,
    paddingVertical: 0,
    borderWidth: 1,
    borderRadius: 9,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
    lineHeight: undefined,
  },
});
