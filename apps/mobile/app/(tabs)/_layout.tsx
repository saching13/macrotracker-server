import Ionicons from '@expo/vector-icons/Ionicons';
import { glass, layout, typography } from '@macrotracker/design-tokens';
import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../src/theme';

type Icon = ComponentProps<typeof Ionicons>['name'];

const TABS: { name: string; title: string; icon: Icon }[] = [
  { name: 'index', title: 'Home', icon: 'home' },
  { name: 'workout', title: 'Workout', icon: 'barbell' },
  { name: 'history', title: 'History', icon: 'time' },
  { name: 'progress', title: 'Progress', icon: 'stats-chart' },
  { name: 'profile', title: 'Profile', icon: 'person-circle' },
];

/** Glass (the functional layer): blur under a tint, opaque under reduced transparency. */
function TabBarBackground() {
  const { colors, scheme, reduceTransparency } = useTheme();
  if (reduceTransparency) {
    return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.secondaryGroupedBackground }]} />;
  }
  return (
    <BlurView intensity={glass.nativeIntensity} tint={scheme} style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.glassTint }]} />
    </BlurView>
  );
}

export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.label,
        tabBarInactiveTintColor: colors.secondaryLabel,
        tabBarLabelStyle: {
          fontFamily: typography.caption.fontFamily,
          fontSize: typography.caption.fontSize,
        },
        tabBarBackground: () => <TabBarBackground />,
        tabBarStyle: {
          position: 'absolute',
          minHeight: layout.tabHeight,
          borderTopColor: colors.separator,
          borderTopWidth: StyleSheet.hairlineWidth,
          backgroundColor: 'transparent',
          elevation: 0,
        },
        sceneStyle: { backgroundColor: colors.groupedBackground },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            tabBarButtonTestID: `tab-${t.name}`,
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons
                name={focused ? t.icon : (`${t.icon}-outline` as Icon)}
                color={typeof color === 'string' ? color : colors.label}
                size={size}
              />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
