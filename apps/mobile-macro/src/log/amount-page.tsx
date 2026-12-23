import { apple } from '@macrotracker/design-tokens';
import { AppButton, AppText, ErrorText, Icon, useAppTheme } from '@macrotracker/native-ui';
import { type Amount, parseAmount, type ServingOption } from '@macrotracker/shared';
import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, type TextInputInstance, View } from 'react-native';
import { fieldText, decimalSeparator } from '../ui/format';
import { BarButtons, BarPage } from './bar-page';
import { FRACTIONS, pressKey } from './keypad';
import { withinLimit } from './limit';

export interface AmountField {
  text: string;
  /** What it says, or why it can't be used. The number it started with stays exact until the text changes. */
  amount: Amount;
  /** Whether it says something else than it started with. */
  changed: boolean;
  type: (text: string) => void;
  press: (key: string) => void;
  /** The next key replaces what's there. */
  freshen: () => void;
  /** Starts over with this number, as for another unit. */
  restart: (from: number) => void;
  /** The number it started with is now this one. What's been typed stays. */
  follow: (from: number) => void;
}

/** The amount being typed, on the keypad or a keyboard. */
export function useAmountField(start: number): AmountField {
  const [from, setFrom] = useState(start);
  const [text, setText] = useState(() => fieldText(start));
  const [fresh, setFresh] = useState(true);
  const changed = text !== fieldText(from);
  const restart = (n: number) => {
    setFrom(n);
    setText(fieldText(n));
    setFresh(true);
  };
  return {
    text,
    changed,
    amount:
      changed || !(from > 0) ? withinLimit(parseAmount(text, decimalSeparator)) : { ok: true, value: from },
    type: (t) => {
      setText(t);
      setFresh(false);
    },
    press: (key) => {
      setText(pressKey(text, key, fresh));
      setFresh(false);
    },
    freshen: () => setFresh(true),
    restart,
    follow: (n) => {
      if (n === from) return;
      if (changed) setFrom(n);
      else restart(n);
    },
  };
}

const UNIT_NAMES: Record<string, string> = {
  g: 'grams',
  oz: 'ounces',
  ml: 'milliliters',
  'fl oz': 'fluid ounces',
  cup: 'cups',
  tbsp: 'tablespoons',
  tsp: 'teaspoons',
  L: 'liters',
  serving: 'servings',
};
const amountLabel = (unit: string) =>
  UNIT_NAMES[unit] ? `Amount in ${UNIT_NAMES[unit]}` : `Amount (${unit})`;

export const sameOption = (a: ServingOption, b: ServingOption) =>
  a.label === b.label && a.base_amount === b.base_amount;

export interface AmountButton {
  title: string;
  onPress: () => void;
  kind?: 'prominent' | 'tinted';
}

/**
 * Amount's page: the number and what it comes to, then `children`, scrolling
 * under the buttons at the bottom. Tapping the number opens the keypad above
 * them. The number is a real text field, so a keyboard and VoiceOver work too.
 */
export function AmountPage({
  field,
  unit,
  summary,
  detail,
  note,
  units,
  buttons,
  busy = false,
  error,
  children,
}: {
  field: AmountField;
  unit: string;
  /** "146 kcal"; null while the amount can't be used. */
  summary: string | null;
  /** Under it: the brand, or a name too long for the navigation bar. */
  detail?: string | null;
  /** Above everything. */
  note?: ReactNode;
  /** Units to choose from; left out, the unit can't be changed. */
  units?: {
    options: readonly ServingOption[];
    selected: ServingOption;
    describe: (o: ServingOption) => string;
    onSelect: (o: ServingOption) => void;
  };
  buttons: readonly AmountButton[];
  busy?: boolean;
  error: string | null;
  children: ReactNode;
}) {
  const { colors, scheme } = useAppTheme();
  const input = useRef<TextInputInstance>(null);
  const [open, setOpen] = useState(false);
  // Said when the amount is used, not while "0.5" is still "0".
  const [tried, setTried] = useState(false);
  const reason = tried && !field.amount.ok ? field.amount.reason : null;
  const edit = (act: () => void) => {
    setTried(false);
    act();
  };
  const done = () => {
    setTried(true);
    setOpen(false);
    input.current?.blur();
  };
  const bar = (
    <>
      {open ? (
        <Keypad label={amountLabel(unit)} onKey={(k) => edit(() => field.press(k))} onDone={done} />
      ) : null}
      <ErrorText>{error}</ErrorText>
      <BarButtons>
        {buttons.map((b) => (
          <AppButton
            key={b.title}
            title={b.title}
            kind={b.kind}
            disabled={busy}
            onPress={() => {
              setTried(true);
              if (field.amount.ok) b.onPress();
            }}
          />
        ))}
      </BarButtons>
    </>
  );
  return (
    <BarPage testID="amount-page" bar={bar}>
      {note}
      <View style={styles.top}>
        <Pressable
          accessible={false}
          onPress={() => input.current?.focus()}
          style={[
            styles.amount,
            {
              backgroundColor: colors.secondaryGroupedBackground,
              borderColor: open ? colors.tint : 'transparent',
            },
          ]}
        >
          <TextInput
            ref={input}
            testID="amount"
            accessibilityLabel={amountLabel(unit)}
            value={field.text}
            onChangeText={(t) => edit(() => field.type(t))}
            onFocus={() => {
              field.freshen();
              setOpen(true);
            }}
            onSubmitEditing={done}
            // The keypad below is used instead; a real keyboard still types here.
            showSoftInputOnFocus={false}
            selectTextOnFocus
            autoCorrect={false}
            keyboardAppearance={scheme}
            maxFontSizeMultiplier={2}
            returnKeyType="done"
            style={[apple.text.largeTitle, styles.input, { color: colors.label }]}
          />
          <AppText variant="title2" color="secondaryLabel" maxFontSizeMultiplier={2} style={styles.unit}>
            {unit}
          </AppText>
        </Pressable>
        <AppText color="secondaryLabel" style={styles.center} testID="amount-summary">
          {summary ?? '–'}
        </AppText>
        {detail ? (
          <AppText variant="subheadline" color="secondaryLabel" style={styles.center}>
            {detail}
          </AppText>
        ) : null}
        <ErrorText>{reason}</ErrorText>
      </View>
      {units && units.options.length > 1 ? (
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Unit">
          {units.options.map((o) => {
            const on = sameOption(o, units.selected);
            return (
              <Pressable
                key={`${o.label}/${o.base_amount}`}
                accessibilityRole="radio"
                accessibilityLabel={units.describe(o)}
                accessibilityState={{ checked: on }}
                onPress={() => edit(() => units.onSelect(o))}
                style={({ pressed }) => [
                  styles.chip,
                  { backgroundColor: on ? colors.tintFill : colors.fill, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <AppText
                  variant="subheadline"
                  color={on ? 'onTint' : 'label'}
                  style={on ? styles.chosen : null}
                >
                  {units.describe(o)}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {children}
    </BarPage>
  );
}

const DIGITS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  [decimalSeparator, '0', 'delete'],
];

function Keypad({
  label,
  onKey,
  onDone,
}: {
  label: string;
  onKey: (key: string) => void;
  onDone: () => void;
}) {
  const { colors } = useAppTheme();
  const key = (k: string, name: string, small = false) => (
    <Pressable
      key={k}
      accessibilityRole="keyboardkey"
      accessibilityLabel={name}
      onPress={() => onKey(k)}
      style={({ pressed }) => [
        styles.key,
        small ? styles.fraction : null,
        { backgroundColor: pressed === small ? colors.secondaryGroupedBackground : colors.fill },
      ]}
    >
      {k === 'delete' ? (
        <Icon name="backspace" />
      ) : (
        // As on the system's keypads, the keys grow only a little.
        <AppText variant={small ? 'body' : 'title2'} maxFontSizeMultiplier={1.3} style={styles.digit}>
          {k}
        </AppText>
      )}
    </Pressable>
  );
  return (
    <View testID="keypad" style={styles.keypad}>
      <View style={styles.keypadTop}>
        <AppText variant="subheadline" color="secondaryLabel" maxFontSizeMultiplier={2} style={styles.fill}>
          {label}
        </AppText>
        <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={onDone} style={styles.done}>
          <AppText variant="headline" color="tintText" maxFontSizeMultiplier={2}>
            Done
          </AppText>
        </Pressable>
      </View>
      <View style={styles.keys}>{FRACTIONS.map((f) => key(f.key, f.label, true))}</View>
      {DIGITS.map((row) => (
        <View key={row[0]} style={styles.keys}>
          {row.map((k) =>
            key(k, k === 'delete' ? 'Delete' : k === '.' ? 'Decimal point' : k === ',' ? 'Decimal comma' : k),
          )}
        </View>
      ))}
    </View>
  );
}

const { minTouch } = apple.metrics;
const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { alignItems: 'center', gap: 6 },
  amount: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 8,
    maxWidth: '100%',
    borderWidth: 2,
    borderRadius: 20,
    borderCurve: 'continuous',
    paddingHorizontal: 24,
    paddingVertical: 4,
  },
  // The line height would push the typed text off center on iOS.
  input: {
    minWidth: 40,
    minHeight: 52,
    maxWidth: '100%',
    paddingVertical: 0,
    lineHeight: undefined,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  unit: { flexShrink: 1 },
  center: { textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  chip: {
    minHeight: minTouch,
    borderRadius: minTouch / 2,
    paddingHorizontal: 16,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  chosen: { fontWeight: '600' },
  keypad: { gap: 7 },
  keypadTop: { flexDirection: 'row', alignItems: 'center' },
  done: { minHeight: minTouch, minWidth: minTouch, justifyContent: 'center', alignItems: 'flex-end' },
  keys: { flexDirection: 'row', gap: 7 },
  key: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fraction: { minHeight: minTouch },
  digit: { textAlign: 'center' },
});
