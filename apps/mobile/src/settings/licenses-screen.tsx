import { space, typography } from '@macrotracker/design-tokens';
import { StyleSheet, Text, View } from 'react-native';
import { StackPage } from '../stack-page';
import { Divider } from '../stats/ui/parts';
import { useTheme } from '../theme';
import { Card, SectionHeader } from '../ui';
import { LIBRARY_LICENSES, type LicenseEntry, OFL_TEXT, PROJECT_LICENSES } from './licenses';

/** Settings › Licenses: the font, the exercise data and the libraries the app ships. */
export function LicensesScreen() {
  const { colors } = useTheme();
  return (
    <StackPage title="Licenses">
      <SectionHeader>This app</SectionHeader>
      <Entries entries={PROJECT_LICENSES} />
      <SectionHeader>Open-source libraries</SectionHeader>
      <Entries entries={LIBRARY_LICENSES} />
      <SectionHeader>Figtree: SIL Open Font License</SectionHeader>
      <Card>
        <Text
          style={[typography.footnote, styles.license, { color: colors.secondaryLabel }]}
          testID="ofl-text"
          selectable
        >
          {OFL_TEXT}
        </Text>
      </Card>
    </StackPage>
  );
}

function Entries({ entries }: { entries: LicenseEntry[] }) {
  const { colors } = useTheme();
  return (
    <Card>
      {entries.map((e, i) => (
        <View key={e.title}>
          {i > 0 ? <Divider /> : null}
          <View style={styles.entry} accessible accessibilityLabel={`${e.title}, ${e.license}. ${e.detail}`}>
            <Text style={[typography.body, { color: colors.label, fontWeight: '600' }]}>{e.title}</Text>
            <Text style={[typography.footnote, { color: colors.label }]}>{e.license}</Text>
            <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>{e.detail}</Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  entry: { paddingVertical: space.m, paddingHorizontal: space.l, gap: 2 },
  license: { padding: space.l },
});
