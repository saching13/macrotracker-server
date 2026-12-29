import { type MenuAction, type MenuComponentRef, MenuView } from '@expo/ui/community/menu';
import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { apple } from '@macrotracker/design-tokens';
import { type ReactNode, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View } from 'react-native';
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
  onPress?: () => void;
  /** Opens these instead. */
  submenu?: readonly MenuItem[];
}

/** Runs the item with this key, in a submenu too. */
function press(items: readonly MenuItem[], key: string): void {
  for (const i of items) {
    if (i.submenu) press(i.submenu, key);
    else if (i.key === key && !i.disabled) i.onPress?.();
  }
}

/**
 * Runs what was picked in a menu. Android reports the pick before its menu
 * has closed: a screen opened then loses its keyboard to the closing menu, so
 * this waits for the app to have the focus back.
 */
function onceClosed(run: () => void): void {
  if (Platform.OS !== 'android') {
    run();
    return;
  }
  let ran = false;
  const go = () => {
    if (ran) return;
    ran = true;
    clearTimeout(timer);
    focus.remove();
    run();
  };
  const timer = setTimeout(go, 500);
  const focus = AppState.addEventListener('focus', go);
}

const toAction = (item: MenuItem): MenuAction => ({
  id: item.key,
  title: item.title,
  image: item.icon ? sfSymbol(item.icon) : undefined,
  state: item.checked === undefined ? undefined : item.checked ? 'on' : 'off',
  attributes: { destructive: item.destructive, disabled: item.disabled },
  ...(item.submenu ? { subactions: item.submenu.map(toAction) } : {}),
});

const toActions = (items: readonly MenuItem[]): MenuAction[] => {
  const sections = [...new Set(items.map((i) => i.section ?? 0))];
  if (sections.length < 2) return items.map(toAction);
  return sections.map((s) => ({
    id: `section-${s}`,
    title: '',
    displayInline: true,
    subactions: items.filter((i) => (i.section ?? 0) === s).map(toAction),
  }));
};

/**
 * A menu's trigger as wide as its row. iOS measures the trigger by its
 * content, where a child flexing along a row fills the width; Android gives
 * it no width limit at all, so there it's told the row's.
 */
function FullWidth({
  testID,
  children,
}: {
  testID?: string;
  children: (width: number | undefined) => ReactNode;
}) {
  const [width, setWidth] = useState<number>();
  if (Platform.OS !== 'android') return children(undefined);
  return (
    <View testID={testID && `${testID}-row`} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {children(width)}
    </View>
  );
}

/**
 * A row that opens on a tap and shows the system's menu when held. Screen
 * readers get the items as actions. Nothing says a row can be held, so offer
 * the same items on the screen it opens.
 */
export function ContextMenu({
  items,
  onPress,
  accessibilityLabel,
  testID,
  children,
}: {
  items: readonly MenuItem[];
  onPress: () => void;
  accessibilityLabel: string;
  testID?: string;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const menu = useRef<MenuComponentRef>(null);
  return (
    <FullWidth testID={testID}>
      {(width) => (
        <MenuView
          ref={menu}
          shouldOpenOnLongPress
          actions={toActions(items)}
          onPressAction={(e) => onceClosed(() => press(items, e.nativeEvent.event))}
        >
          <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityActions={items
              .filter((i) => !i.disabled && !i.submenu)
              .map((i) => ({ name: i.key, label: i.title }))}
            onAccessibilityAction={(e) => press(items, e.nativeEvent.actionName)}
            onPress={onPress}
            // Handled even where the system opens the menu, so letting go isn't a tap.
            onLongPress={() => {
              if (Platform.OS === 'android') menu.current?.show();
            }}
            style={({ pressed }) => [
              styles.trigger,
              { backgroundColor: pressed ? colors.fill : colors.secondaryGroupedBackground },
              width === undefined ? null : { width },
            ]}
          >
            <View style={styles.fill}>{children}</View>
          </Pressable>
        </MenuView>
      )}
    </FullWidth>
  );
}

/** The system's menu, opened in place by tapping `children`. */
export function Menu({
  items,
  accessibilityLabel,
  testID,
  width,
  children,
}: {
  items: readonly MenuItem[];
  accessibilityLabel: string;
  testID?: string;
  /** The trigger's width, where it isn't its content's. */
  width?: number;
  children: ReactNode;
}) {
  return (
    <MenuView
      actions={toActions(items)}
      onPressAction={(e) => onceClosed(() => press(items, e.nativeEvent.event))}
    >
      <View
        testID={testID}
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={[styles.trigger, width === undefined ? null : { width }]}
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
  const row = (width: number | undefined) => (
    <Menu
      testID={testID}
      width={width}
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
  return <FullWidth testID={testID}>{row}</FullWidth>;
}

/** A row that opens a menu wherever it's tapped. */
export function MenuRow({
  title,
  value,
  tone,
  items,
  testID,
}: {
  title: string;
  value?: string;
  tone?: 'tint';
  items: readonly MenuItem[];
  testID?: string;
}) {
  const { colors } = useAppTheme();
  const row = (width: number | undefined) => (
    <Menu testID={testID} items={items} width={width} accessibilityLabel={rowLabel(title, value)}>
      <View style={styles.fill}>
        <RowContent
          title={title}
          value={value}
          tone={tone}
          accessory={tone ? undefined : <Icon name="more" size={18} color={colors.tertiaryLabel} />}
        />
      </View>
    </Menu>
  );
  return <FullWidth testID={testID}>{row}</FullWidth>;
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
  trigger: { minHeight: apple.metrics.minTouch, flexDirection: 'row', alignItems: 'center' },
  fill: { flex: 1 },
});
