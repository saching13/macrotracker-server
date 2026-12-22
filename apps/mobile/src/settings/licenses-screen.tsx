import { AppText, ListRow, Page, Section } from '@macrotracker/native-ui';
import { StyleSheet } from 'react-native';
import { LIBRARY_LICENSES, type LicenseEntry, OFL_TEXT, PROJECT_LICENSES } from './licenses';

const entries = (list: LicenseEntry[]) =>
  list.map((e) => <ListRow key={e.title} title={e.title} subtitle={`${e.license}. ${e.detail}`} />);

/** Settings › Licenses: the font, the exercise data and the libraries the app ships. */
export function LicensesScreen() {
  return (
    <Page>
      <Section title="This App">{entries(PROJECT_LICENSES)}</Section>
      <Section title="Open-Source Libraries">{entries(LIBRARY_LICENSES)}</Section>
      <Section title="Figtree: SIL Open Font License">
        <AppText
          variant="footnote"
          color="secondaryLabel"
          style={styles.license}
          testID="ofl-text"
          selectable
        >
          {OFL_TEXT}
        </AppText>
      </Section>
    </Page>
  );
}

const styles = StyleSheet.create({ license: { padding: 16 } });
