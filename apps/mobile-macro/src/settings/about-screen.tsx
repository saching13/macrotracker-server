import { appInfo } from '@macrotracker/mobile-core';
import { ErrorText, ListRow, Page, Section } from '@macrotracker/native-ui';
import Constants from 'expo-constants';
import { useState } from 'react';
import { Linking, Platform } from 'react-native';
import { FOOD_LICENSES, LIBRARY_LICENSES, type LicenseEntry, PROJECT_LICENSES } from './licenses';

/** Settings › About and Licenses: which build this is, and whose work is in it. */
export function AboutScreen() {
  const [error, setError] = useState<string | null>(null);
  const info = appInfo(Constants.expoConfig, Platform.OS, __DEV__);
  const open = (url: string) => {
    setError(null);
    Linking.openURL(url).catch(() => setError(`Couldn’t open ${url}`));
  };
  const entries = (list: readonly LicenseEntry[]) =>
    list.map(({ title, license, detail, url }) => (
      <ListRow
        key={title}
        title={title}
        subtitle={`${license}. ${detail}`}
        onPress={url ? () => open(url) : undefined}
      />
    ));
  return (
    <Page>
      <Section>
        <ListRow title="Version" value={info.label} testID="about-version" />
        <ListRow title="Commit" value={info.commit ?? 'Unknown'} testID="about-commit" />
      </Section>
      <ErrorText>{error}</ErrorText>
      <Section title="Food Data">{entries(FOOD_LICENSES)}</Section>
      <Section title="This App">{entries(PROJECT_LICENSES)}</Section>
      <Section title="Open-Source Libraries">{entries(LIBRARY_LICENSES)}</Section>
    </Page>
  );
}
