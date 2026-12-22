import { ListRow, Page, Section } from '@macrotracker/native-ui';
import { LIBRARY_LICENSES, type LicenseEntry, PROJECT_LICENSES } from './licenses';

const entries = (list: LicenseEntry[]) =>
  list.map((e) => <ListRow key={e.title} title={e.title} subtitle={`${e.license}. ${e.detail}`} />);

/** Settings › Licenses: the exercise data and the libraries the app ships. */
export function LicensesScreen() {
  return (
    <Page>
      <Section title="This App">{entries(PROJECT_LICENSES)}</Section>
      <Section title="Open-Source Libraries">{entries(LIBRARY_LICENSES)}</Section>
    </Page>
  );
}
