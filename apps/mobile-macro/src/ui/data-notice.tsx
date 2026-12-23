import { AppText, Loading, Page } from '@macrotracker/native-ui';
import { useDataState } from '../data/provider';

/** What a screen shows while its data (a hook's null) isn't there: a spinner, or why it won't come. */
export function DataNotice() {
  const state = useDataState();
  if (state === 'loading' || state === 'ready') return <Loading />;
  return (
    <Page>
      <AppText accessibilityRole="alert" color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        {state === 'error'
          ? 'The diary on this phone couldn’t be opened. Close the app and open it again.'
          : 'This phone still has another account’s diary. Open Settings to see about it.'}
      </AppText>
    </Page>
  );
}
