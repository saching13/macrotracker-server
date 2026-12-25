import { TabStack } from '../../../src/navigation/tab-stack';

/** A link into this tab opens with the tab's root under it. */
export const unstable_settings = { anchor: 'body' };

export default function BodyTab() {
  return (
    <TabStack
      root="body"
      title="Body"
      screens={{
        measurements: 'Measurements',
        // The screen says which.
        'metric/[key]': '',
        'photos/index': 'Photos',
        'photos/[id]': 'Photo',
        compare: 'Compare',
      }}
    />
  );
}
