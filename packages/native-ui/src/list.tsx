import { apple } from '@macrotracker/design-tokens';
import { Children, Fragment, type ReactNode } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  type TextInputProps,
  View,
  useWindowDimensions,
} from 'react-native';
import { Icon } from './icon.tsx';
import { useKeyboardRoom, useNoHeaderTopInset, usePageBottomInset } from './inset.tsx';
import { closeOpenSwipe } from './swipe.tsx';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

const { listRadius, margin, minTouch, rowHeight } = apple.metrics;

/** Above this text size a row's value goes under its title instead of beside it. */
const STACK_FROM = 1.5;

/** Whether text is so large that things side by side should go under each other. */
export const useLargeText = (): boolean => useWindowDimensions().fontScale > STACK_FROM;

/** A grouped-list screen: scrolls under the system bars, and dragging puts the keyboard away. */
export function Page({
  children,
  refreshing = false,
  onRefresh,
  noHeader = false,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** The screen shows no navigation bar, so the page itself clears the status bar. */
  noHeader?: boolean;
}) {
  const { colors } = useAppTheme();
  const bottom = usePageBottomInset();
  const keyboardRoom = useKeyboardRoom();
  const top = useNoHeaderTopInset();
  return (
    <ScrollView
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={[
        styles.page,
        { paddingBottom: bottom + margin * 2, paddingTop: margin + (noHeader ? top : 0) },
      ]}
      contentInsetAdjustmentBehavior="automatic"
      {...keyboardRoom}
      onScrollBeginDrag={closeOpenSwipe}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined
      }
    >
      {children}
    </ScrollView>
  );
}

/** An inset grouped section: rows on one card, with separators between them. */
export function Section({
  title,
  footer,
  children,
}: {
  title?: string;
  footer?: string;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  // toArray drops null and false, so a skipped row leaves no separator behind.
  const rows = Children.toArray(children);
  return (
    <View>
      {title ? (
        <AppText variant="headline" color="secondaryLabel" accessibilityRole="header" style={styles.header}>
          {title}
        </AppText>
      ) : null}
      <View style={[styles.card, { backgroundColor: colors.secondaryGroupedBackground }]}>
        {rows.map((row, i) => (
          <Fragment key={i}>
            {i > 0 ? (
              <View testID="separator" style={[styles.separator, { backgroundColor: colors.separator }]} />
            ) : null}
            {row}
          </Fragment>
        ))}
      </View>
      {footer ? (
        <AppText variant="footnote" color="secondaryLabel" style={styles.footer}>
          {footer}
        </AppText>
      ) : null}
    </View>
  );
}

/** A row's text: the title (and subtitle), then the value beside it, or under it at large text sizes. */
export function RowContent({
  title,
  subtitle,
  value,
  tone = 'default',
  control,
  accessory,
  testID,
}: {
  title: string;
  subtitle?: string;
  value?: string;
  tone?: 'default' | 'tint' | 'destructive';
  /** Something wide to change the value with, such as a date button: beside the title, or under it at large text sizes. */
  control?: ReactNode;
  accessory?: ReactNode;
  testID?: string;
}) {
  const stacked = useLargeText();
  const color = tone === 'tint' ? 'tintText' : tone === 'destructive' ? 'red' : 'label';
  return (
    <View style={styles.row}>
      <View testID={testID} style={[styles.content, { flexDirection: stacked ? 'column' : 'row' }]}>
        <View style={stacked ? null : value ? styles.titleWithValue : styles.title}>
          <AppText color={color}>{title}</AppText>
          {subtitle ? (
            <AppText variant="subheadline" color="secondaryLabel">
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {value ? (
          <AppText color="secondaryLabel" style={stacked ? null : styles.value}>
            {value}
          </AppText>
        ) : null}
        {control ? <View style={stacked ? styles.stackedControl : styles.control}>{control}</View> : null}
      </View>
      {accessory}
    </View>
  );
}

/** What a screen reader says for a row. */
export const rowLabel = (title: string, value?: string, subtitle?: string) =>
  [value ? `${title}: ${value}` : title, subtitle].filter(Boolean).join(', ');

export function ListRow({
  title,
  subtitle,
  value,
  onPress,
  accessory,
  tone = 'default',
  disabled = false,
  selected,
  testID,
}: {
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  /** After the text. Left out, a pressable row in the default tone gets a chevron; null shows nothing. */
  accessory?: ReactNode;
  tone?: 'default' | 'tint' | 'destructive';
  disabled?: boolean;
  /** For a list to pick one from: the chosen row has a check, and none has a chevron. */
  selected?: boolean;
  testID?: string;
}) {
  const { colors } = useAppTheme();
  const chevron = <Icon name="chevron" size={14} color={colors.tertiaryLabel} />;
  const content = (
    <RowContent
      title={title}
      subtitle={subtitle}
      value={value}
      tone={tone}
      accessory={
        selected !== undefined ? (
          selected ? (
            <Icon name="check" size={18} color={colors.tint} />
          ) : null
        ) : accessory === undefined && onPress && tone === 'default' ? (
          chevron
        ) : (
          accessory
        )
      }
      testID={testID ? `${testID}-content` : undefined}
    />
  );
  const label = rowLabel(title, value, subtitle);
  if (!onPress) {
    // A row holding its own control must leave that control reachable.
    return accessory ? (
      <View testID={testID}>{content}</View>
    ) : (
      <View testID={testID} accessible accessibilityLabel={label}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? { disabled } : { disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        pressed ? { backgroundColor: colors.fill } : null,
        disabled ? styles.disabled : null,
      ]}
    >
      {content}
    </Pressable>
  );
}

export function SwitchRow({
  title,
  subtitle,
  value,
  onChange,
}: {
  title: string;
  subtitle?: string;
  value: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <RowContent
      title={title}
      subtitle={subtitle}
      accessory={
        <Switch
          accessibilityLabel={title}
          accessibilityHint={subtitle}
          value={value}
          onValueChange={onChange}
        />
      }
    />
  );
}

/** A labeled text field in a row, typed at the trailing edge. */
export function FieldRow({
  title,
  style,
  accessory,
  ...input
}: {
  title: string;
  /** After the field, such as a button that fills it in. */
  accessory?: ReactNode;
} & TextInputProps) {
  const { colors } = useAppTheme();
  const stacked = useWindowDimensions().fontScale > STACK_FROM;
  const field = (
    <TextInput
      accessibilityLabel={title}
      placeholderTextColor={colors.tertiaryLabel}
      {...input}
      style={[
        apple.text.body,
        styles.field,
        { color: colors.label, textAlign: stacked ? 'left' : 'right' },
        accessory && stacked ? styles.title : null,
        style,
      ]}
    />
  );
  return (
    <View style={[styles.row, styles.fieldRow, stacked ? styles.stackedField : null]}>
      <AppText style={stacked ? null : styles.title}>{title}</AppText>
      {accessory && stacked ? (
        <View style={styles.fieldAccessory}>
          {field}
          {accessory}
        </View>
      ) : (
        <>
          {field}
          {accessory}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: margin, gap: 24 },
  header: { paddingHorizontal: margin, paddingBottom: 7 },
  footer: { paddingHorizontal: margin, paddingTop: 7 },
  card: { borderRadius: listRadius, borderCurve: 'continuous', overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: margin },
  row: {
    minHeight: rowHeight,
    paddingHorizontal: margin,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  content: { flex: 1, columnGap: 12 },
  title: { flexGrow: 1, flexShrink: 1 },
  // A long value wraps, not the title.
  titleWithValue: { flexShrink: 0, maxWidth: '65%' },
  value: { flex: 1, textAlign: 'right' },
  control: { alignSelf: 'center' },
  stackedControl: { alignSelf: 'flex-start', marginTop: 4 },
  // The field itself is a full tap area high.
  fieldRow: { paddingVertical: 4 },
  stackedField: { flexDirection: 'column', alignItems: 'stretch', gap: 0 },
  fieldAccessory: { flexDirection: 'row', alignItems: 'center' },
  // The line height would push the typed text off center on iOS.
  field: { minWidth: 96, minHeight: minTouch, paddingVertical: 0, lineHeight: undefined },
  disabled: { opacity: 0.4 },
});
