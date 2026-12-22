import { Stack } from 'expo-router';

/** The system's search field, under the current screen's title. */
export function SearchField({
  placeholder,
  onChange,
}: {
  placeholder: string;
  /** Called with '' when the search is canceled. */
  onChange: (text: string) => void;
}) {
  return (
    <Stack.SearchBar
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
