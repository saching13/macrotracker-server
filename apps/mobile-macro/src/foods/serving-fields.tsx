import { apple } from '@macrotracker/design-tokens';
import { AppText, Icon, ListRow, Section, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import type { ServingDraft } from './food-form';

/** The food's named servings: a name and how much one holds, in the food's unit. */
export function ServingFields({
  servings,
  unit,
  onChange,
}: {
  servings: readonly ServingDraft[];
  unit: string;
  onChange: (fn: (all: ServingDraft[]) => ServingDraft[]) => void;
}) {
  const { colors, scheme } = useAppTheme();
  const stacked = useLargeText();
  const patch = (key: string, p: Partial<ServingDraft>) =>
    onChange((all) => all.map((s) => (s.key === key ? { ...s, ...p } : s)));
  return (
    <Section
      title="Named Servings"
      footer="Such as a slice, a cup or the whole package: more ways to log this food."
    >
      {servings.map((s, i) => (
        <View key={s.key} style={styles.row}>
          <View style={[styles.fields, stacked ? styles.stacked : null]}>
            <TextInput
              accessibilityLabel={`Serving ${i + 1} Name`}
              value={s.label}
              placeholder="Slice"
              maxLength={100}
              autoCapitalize="none"
              placeholderTextColor={colors.tertiaryLabel}
              keyboardAppearance={scheme}
              onChangeText={(label) => patch(s.key, { label })}
              style={[apple.text.body, styles.input, stacked ? null : styles.name, { color: colors.label }]}
            />
            <View style={styles.amount}>
              <TextInput
                accessibilityLabel={`Serving ${i + 1} Amount, ${unit}`}
                value={s.amount}
                placeholder="Amount"
                maxLength={20}
                keyboardType="numbers-and-punctuation"
                placeholderTextColor={colors.tertiaryLabel}
                keyboardAppearance={scheme}
                onChangeText={(amount) => patch(s.key, { amount })}
                style={[
                  apple.text.body,
                  styles.input,
                  styles.number,
                  { color: colors.label, textAlign: stacked ? 'left' : 'right' },
                ]}
              />
              <AppText color="secondaryLabel">{unit}</AppText>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${s.label.trim() || `Serving ${i + 1}`}`}
            onPress={() => onChange((all) => all.filter((x) => x.key !== s.key))}
            style={styles.remove}
          >
            <Icon name="remove" color={colors.red} />
          </Pressable>
        </View>
      ))}
      <ListRow
        title="Add Serving"
        tone="tint"
        onPress={() => onChange((all) => [...all, { key: randomUUID(), label: '', amount: '' }])}
      />
    </Section>
  );
}

const { margin, minTouch } = apple.metrics;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: margin, paddingVertical: 4 },
  fields: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 0 },
  // The line height would push the typed text off center on iOS.
  input: { minHeight: minTouch, paddingVertical: 0, lineHeight: undefined },
  name: { flex: 1 },
  amount: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  number: { minWidth: 72, flexShrink: 1 },
  remove: { minWidth: minTouch, minHeight: minTouch, alignItems: 'center', justifyContent: 'center' },
});
