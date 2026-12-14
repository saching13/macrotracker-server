import { radius, typography } from '@macrotracker/design-tokens';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, type TextInputProps } from 'react-native';
import { useTheme } from '../../theme';

/**
 * A compact number field for a set row. It keeps what's typed while editing
 * and commits on blur or return, so a half-typed "82." never reaches the
 * database; the shown text follows the stored value otherwise.
 */
export function NumberCell({
  value,
  placeholder,
  onCommit,
  label,
  width = 56,
  done,
  keyboardType = 'decimal-pad',
  ...rest
}: {
  /** The stored value, formatted ('' when empty). */
  value: string;
  placeholder?: string;
  onCommit: (text: string) => void;
  label: string;
  width?: number;
  done?: boolean;
} & Pick<TextInputProps, 'keyboardType' | 'testID'>) {
  const { colors, scheme } = useTheme();
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);
  const commit = () => {
    setEditing(false);
    if (text !== value) onCommit(text);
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
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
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
