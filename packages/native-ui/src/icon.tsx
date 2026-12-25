import { type SymbolViewProps, SymbolView } from 'expo-symbols';
import { type ColorValue, View } from 'react-native';
import { useAppTheme } from './theme.tsx';

type Symbols = Exclude<SymbolViewProps['name'], string>;

/** SF Symbols on iOS, Material Symbols on Android. */
const SYMBOLS = {
  workout: { ios: 'dumbbell', android: 'fitness_center' },
  history: { ios: 'clock', android: 'history' },
  exercises: { ios: 'list.bullet', android: 'list' },
  progress: { ios: 'chart.bar', android: 'bar_chart' },
  account: { ios: 'person', android: 'person' },
  add: { ios: 'plus', android: 'add' },
  calendar: { ios: 'calendar', android: 'calendar_month' },
  filter: { ios: 'line.3.horizontal.decrease', android: 'filter_list' },
  filterOn: { ios: 'line.3.horizontal.decrease.circle.fill', android: 'filter_list' },
  archive: { ios: 'archivebox', android: 'archive' },
  photo: { ios: 'photo', android: 'image' },
  more: { ios: 'ellipsis', android: 'more_horiz' },
  choose: { ios: 'chevron.up.chevron.down', android: 'unfold_more' },
  chevron: { ios: 'chevron.right', android: 'chevron_right' },
  previous: { ios: 'chevron.left', android: 'chevron_left' },
  check: { ios: 'checkmark', android: 'check' },
  back: { ios: 'chevron.left', android: 'arrow_back' },
  backspace: { ios: 'delete.left', android: 'backspace' },
  minimize: { ios: 'chevron.down', android: 'keyboard_arrow_down' },
  close: { ios: 'xmark', android: 'close' },
  trash: { ios: 'trash', android: 'delete' },
  trophy: { ios: 'trophy', android: 'trophy' },
  timer: { ios: 'timer', android: 'timer' },
  remove: { ios: 'minus.circle.fill', android: 'remove_circle' },
  start: { ios: 'play.fill', android: 'play_arrow' },
  edit: { ios: 'pencil', android: 'edit' },
  note: { ios: 'note.text', android: 'sticky_note_2' },
  swap: { ios: 'arrow.triangle.2.circlepath', android: 'swap_horiz' },
  up: { ios: 'arrow.up', android: 'arrow_upward' },
  down: { ios: 'arrow.down', android: 'arrow_downward' },
  copy: { ios: 'plus.square.on.square', android: 'content_copy' },
  link: { ios: 'link', android: 'link' },
  warmup: { ios: 'flame', android: 'local_fire_department' },
  open: { ios: 'chevron.down', android: 'expand_more' },
  addFolder: { ios: 'folder.badge.plus', android: 'create_new_folder' },
  folder: { ios: 'folder', android: 'folder' },
  search: { ios: 'magnifyingglass', android: 'search' },
  barcode: { ios: 'barcode.viewfinder', android: 'barcode_scanner' },
  star: { ios: 'star', android: 'star' },
  starOn: { ios: 'star.fill', android: 'star' },
  'check-in': { ios: 'calendar.badge.checkmark', android: 'event_available' },
  weight: { ios: 'scalemass', android: 'monitor_weight' },
  goal: { ios: 'flag', android: 'flag' },
  warning: { ios: 'exclamationmark.triangle', android: 'warning' },
} as const satisfies Record<string, Symbols>;

export type IconName = keyof typeof SYMBOLS;

/** The SF Symbol's name, for native parts that draw the icon themselves. */
export const sfSymbol = (name: IconName) => SYMBOLS[name].ios;

/** Decorative: the control around it carries the label. */
export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color?: ColorValue }) {
  const { colors } = useAppTheme();
  return (
    <View
      testID={`icon-${name}`}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SymbolView name={SYMBOLS[name]} size={size} tintColor={color ?? colors.label} />
    </View>
  );
}
