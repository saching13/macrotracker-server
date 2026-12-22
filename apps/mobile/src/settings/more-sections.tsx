import { ErrorText, ListRow, Section } from '@macrotracker/native-ui';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform } from 'react-native';
import { useSession } from '../session';
import { WEB_IMPORT_PATH, appInfo, webUrl } from './about';

/** Import and export, on the web: the phone doesn't run imports or write export files. */
export function DataSection() {
  const { serverUrl } = useSession();
  const [error, setError] = useState<string | null>(null);
  const url = webUrl(serverUrl, WEB_IMPORT_PATH);
  const open = () => {
    setError(null);
    if (!url) return;
    Linking.openURL(url).catch(() => setError(`Couldn’t open ${url}`));
  };
  return (
    <>
      <Section
        title="Data"
        footer={`Imports run on the server and arrive here through sync. Both open ${url ?? 'the web app'} in the browser; sign in there with the same account.`}
      >
        <ListRow
          title="Import"
          subtitle="Hevy, Strong or FitNotes, on the web"
          testID="settings-import"
          onPress={open}
        />
        <ListRow title="Export" subtitle="JSON or CSV, on the web" testID="settings-export" onPress={open} />
      </Section>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** The version, build and licenses. */
export function AboutSection() {
  const router = useRouter();
  const info = appInfo(Constants.expoConfig, Platform.OS, __DEV__);
  return (
    <Section title="About">
      <ListRow title="Version" value={info.label} testID="settings-version" />
      {info.commit ? <ListRow title="Commit" value={info.commit} /> : null}
      <ListRow title="Licenses" testID="settings-licenses" onPress={() => router.push('/licenses')} />
    </Section>
  );
}
