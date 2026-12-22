import { type MenuAction, MenuView } from '@expo/ui/community/menu';
import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { apple } from '@macrotracker/design-tokens';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon, type IconName, sfSymbol } from './icon.tsx';
import { RowContent, rowLabel } from './list.tsx';
import { useAppTheme } from './theme.tsx';

export interface Choice<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface MenuItem {
  key: string;
  title: string;
  icon?: IconName;
  destructive?: boolean;
  disabled?: boolean;
  checked?: boolean;
  /** Items with the same number sit together; a divider separates the groups. */
  section?: number;
  onPress: () => void;
}

const toAction = (item: MenuItem): MenuAction => ({
  id: item.key,
  title: item.title,
  image: item.icon ? sfSymbol(item.icon) : undefined,
  state: item.checked === undefined ? undefined : item.checked ? 'on' : 'off',
  attributes: { destructive: item.destructive, disabled: item.disabled },
});

/** The system's menu, opened in place by tapping `children`. */
export function Menu({
  items,
  accessibilityLabel,
  testID,
  children,
}: {
  items: readonly MenuItem[];
  accessibilityLabel: string;
  testID?: string;
  children: ReactNode;
}) {
  const sections = [...new Set(items.map((i) => i.section ?? 0))];
  const actions =
    sections.length < 2
      ? items.map(toAction)
      : sections.map((s) => ({
          id: `section-${s}`,
          title: '',
          displayInline: true,
          subactions: items.filter((i) => (i.section ?? 0) === s).map(toAction),
        }));
  return (
    <MenuView
      actions={actions}
      onPressAction={(e) => items.find((i) => i.key === e.nativeEvent.event)?.onPress()}
    >
      <View
        testID={testID}
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={styles.trigger}
      >
        {children}
      </View>
    </MenuView>
  );
}

/** A row whose value is picked from a menu, in place. */
export function PickerRow<T extends string>({
  title,
  value,
  valueLabel,
  choices,
  onChange,
  testID,
}: {
  title: string;
  /** Null when what's stored isn't one of the choices: `valueLabel` shows it. */
  value: T | null;
  valueLabel?: string;
  choices: readonly Choice<T>[];
  onChange: (v: T) => void;
  testID?: string;
}) {
  const { colors } = useAppTheme();
  const shown = valueLabel ?? choices.find((c) => c.value === value)?.label;
  return (
    <Menu
      testID={testID}
      accessibilityLabel={rowLabel(title, shown)}
      items={choices.map((c) => ({
        key: c.value,
        title: c.label,
        checked: c.value === value,
        disabled: c.disabled,
        onPress: () => onChange(c.value),
      }))}
    >
      <View style={styles.fill}>
        <RowContent
          title={title}
          value={shown}
          accessory={<Icon name="choose" size={14} color={colors.tertiaryLabel} />}
        />
      </View>
    </Menu>
  );
}

/** The system's segmented control. `name` says what it switches, for screen readers. */
export function Segmented<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: readonly Choice<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <SegmentedControl
      accessibilityLabel={name}
      values={options.map((o) => o.label)}
      selectedIndex={options.findIndex((o) => o.value === value)}
      onChange={(e) => {
        const picked = options[e.nativeEvent.selectedSegmentIndex];
        if (picked && picked.value !== value) onChange(picked.value);
      }}
    />
  );
}

const styles = StyleSheet.create({
  // A row, not a column: iOS measures a menu's trigger by its content, and only
  // a child that flexes along a row makes it fill the width.
  trigger: { minHeight: apple.metrics.minTouch, flexDirection: 'row', alignItems: 'center' },
  fill: { flex: 1 },
});
