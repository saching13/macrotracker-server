import type { MenuAction, MenuComponentProps } from '@expo/ui/community/menu';
import { Pressable, Text, View } from 'react-native';

const leaves = (a: MenuAction): MenuAction[] => (a.subactions ? a.subactions.flatMap(leaves) : [a]);

/** Stands in for the system menu, which Jest can't open: always open, each item a `menuitem`. */
export function MenuView({ actions, onPressAction, children }: MenuComponentProps) {
  return (
    <View>
      {children}
      {actions.flatMap(leaves).map((a) => (
        <Pressable
          key={a.id ?? a.title}
          accessibilityRole="menuitem"
          accessibilityLabel={a.title}
          accessibilityState={{ checked: a.state === 'on', disabled: a.attributes?.disabled ?? false }}
          disabled={a.attributes?.disabled}
          onPress={() => onPressAction?.({ nativeEvent: { event: a.id ?? a.title } })}
        >
          <Text />
        </Pressable>
      ))}
    </View>
  );
}
