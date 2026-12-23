import { AppText, Page } from '@macrotracker/native-ui';

/** Stands in for a screen that isn't built yet. */
export function Placeholder({ children = 'This screen isn’t built yet.' }: { children?: string }) {
  return (
    <Page>
      <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        {children}
      </AppText>
    </Page>
  );
}
