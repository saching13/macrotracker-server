import { Stack } from 'expo-router';
import type { ComponentProps } from 'react';

/** The system's search field, under the current screen's title. */
export function SearchField({
  placeholder,
  onChange,
  ref,
  keepBar = false,
}: {
  placeholder: string;
  /** Called with '' when the search is canceled. */
  onChange: (text: string) => void;
  /** To focus it from code. iOS does that only once the screen has finished opening. */
  ref?: ComponentProps<typeof Stack.SearchBar>['ref'];
  /** The navigation bar, with its buttons, stays while searching. */
  keepBar?: boolean;
}) {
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
