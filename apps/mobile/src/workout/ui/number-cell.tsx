import { radius, typography } from '@macrotracker/design-tokens';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, type TextInputProps } from 'react-native';
import { useTheme } from '../../theme';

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
 * A compact number field for a set row. It keeps what's typed while editing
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
  done?: boolean;
  edits?: PendingEdits;
} & Pick<TextInputProps, 'keyboardType' | 'testID'>) {
  const { colors, scheme } = useTheme();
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
      returnKeyType="done"
      onFocus={() => setEditing(true)}
      onChangeText={(t) => {
        typed.current = t;
        setText(t);
      }}
      onBlur={end}
      onSubmitEditing={end}
      style={[
        typography.body,
        styles.cell,
        {
          width,
          color: colors.label,
          backgroundColor: done ? 'transparent' : colors.tertiaryFill,
          fontWeight: '600',
        },
      ]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  cell: {
    minHeight: 36,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radius.control - 4,
    textAlign: 'center',
  },
});
