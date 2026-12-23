import { ListRow, Section } from '@macrotracker/native-ui';
import { View } from 'react-native';

export interface Option<T extends string> {
  value: T;
  title: string;
  /** What choosing it means. */
  detail?: string;
}

/** One question's answers, to pick one from. `name` says what's being chosen. */
export function OptionList<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: readonly Option<T>[];
  /** Null until something is chosen. */
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={name}>
      <Section>
        {options.map((o) => (
          <ListRow
            key={o.value}
            title={o.title}
            subtitle={o.detail}
            selected={o.value === value}
            onPress={() => {
              if (o.value !== value) onChange(o.value);
            }}
          />
        ))}
      </Section>
    </View>
  );
}
