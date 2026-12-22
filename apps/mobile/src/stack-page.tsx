import { space } from '@macrotracker/design-tokens';
import { usePageBottomInset } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useTheme } from './theme';
import { Orb } from './ui';

/**
 * A screen pushed over the tabs (workout detail, editors): the stack's nav
 * bar with its title and an optional header button, over a scrolling page.
 */
export function StackPage({
  title,
  headerRight,
  children,
  scroll = true,
}: {
  title: string;
  headerRight?: () => ReactNode;
  children: ReactNode;
  /** False when the page lays out its own scrolling list. */
  scroll?: boolean;
}) {
  const { colors } = useTheme();
  const bottom = usePageBottomInset();
  const options = { title, ...(headerRight ? { headerRight } : {}) };
  return (
    <>
      <Stack.Screen options={options} />
      {scroll ? (
        <ScrollView
          style={{ backgroundColor: colors.groupedBackground }}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingTop: space.l,
            paddingHorizontal: space.l,
            paddingBottom: bottom + space.xl * 2,
          }}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1, backgroundColor: colors.groupedBackground }}>{children}</View>
      )}
    </>
  );
}

/** The orb while the local database opens. */
export function Loading({ title }: { title: string }) {
  return (
    <StackPage title={title}>
      <View style={{ alignItems: 'center', marginTop: space.xl }}>
        <Orb />
      </View>
    </StackPage>
  );
}
