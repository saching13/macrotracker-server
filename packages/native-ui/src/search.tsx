import { apple } from '@macrotracker/design-tokens';
import { Stack } from 'expo-router';
import { type ComponentProps, type ComponentRef, useImperativeHandle, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Icon } from './icon.tsx';
import { useAppTheme } from './theme.tsx';

type SearchRef = ComponentProps<typeof Stack.SearchBar>['ref'];

/** The system's search field, under the current screen's title. */
export function SearchField(p: {
  placeholder: string;
  /** Called with '' when the search is canceled. */
  onChange: (text: string) => void;
  /** To focus it from code. iOS does that only once the screen has finished opening. */
  ref?: SearchRef;
  /**
   * The navigation bar, with its buttons, stays while searching. On Android
   * this is then a field in the page, so put it first, above what scrolls.
   */
  keepBar?: boolean;
}) {
  // Android's own field opens over the bar and hides its buttons.
  if (p.keepBar && Platform.OS === 'android') return <PageSearchField {...p} />;
  const { placeholder, onChange, ref, keepBar = false } = p;
  return (
    <Stack.SearchBar
      ref={ref}
      hideNavigationBar={keepBar ? false : undefined}
      placeholder={placeholder}
      placement="stacked"
      autoCapitalize="none"
      hideWhenScrolling={false}
      obscureBackground={false}
      onChangeText={(e) => onChange(e.nativeEvent.text)}
      onCancelButtonPress={() => onChange('')}
      onClose={() => onChange('')}
    />
  );
}

function PageSearchField({
  placeholder,
  onChange,
  ref,
}: {
  placeholder: string;
  onChange: (text: string) => void;
  ref?: SearchRef;
}) {
  const { colors, scheme } = useAppTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [text, setText] = useState('');
  const change = (to: string) => {
    setText(to);
    onChange(to);
  };
  // The system field's commands. This one is always open, and has no Cancel.
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    blur: () => input.current?.blur(),
    clearText: () => change(''),
    setText: change,
    cancelSearch: () => {
      input.current?.blur();
      change('');
    },
    toggleCancelButton: () => {},
  }));
  return (
    <View style={[styles.field, { backgroundColor: colors.secondaryGroupedBackground }]}>
      <Icon name="search" size={22} color={colors.secondaryLabel} />
      <TextInput
        ref={input}
        accessibilityRole="search"
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={colors.secondaryLabel}
        value={text}
        onChangeText={change}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        keyboardAppearance={scheme}
        style={[apple.text.body, styles.input, { color: colors.label }]}
      />
      {text ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear Search"
          onPress={() => {
            change('');
            input.current?.focus();
          }}
          style={styles.clear}
        >
          <Icon name="close" size={20} color={colors.secondaryLabel} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    marginHorizontal: apple.metrics.margin,
    marginBottom: 8,
    paddingStart: 14,
    borderRadius: 24,
  },
  input: { flex: 1, paddingVertical: 8 },
  // Material's smallest touch target.
  clear: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
