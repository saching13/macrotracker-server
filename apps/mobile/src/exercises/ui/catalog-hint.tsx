import { AppText } from '@macrotracker/native-ui';
import { StyleSheet } from 'react-native';

/** Why the list is short: the catalog hasn't been downloaded yet (a first launch offline). */
export function CatalogHint() {
  return (
    <AppText variant="footnote" color="secondaryLabel" style={styles.hint}>
      The exercise catalog downloads the first time the phone is online. Your own exercises work now.
    </AppText>
  );
}

const styles = StyleSheet.create({ hint: { paddingHorizontal: 16 } });
