import { AppButton, AppText, Page } from '@macrotracker/native-ui';
import { StyleSheet } from 'react-native';

/** Something that has to come first, and the way there. */
export function FirstDo({ text, button, onPress }: { text: string; button: string; onPress: () => void }) {
  return (
    <Page>
      <AppText style={styles.text}>{text}</AppText>
      <AppButton title={button} onPress={onPress} />
    </Page>
  );
}

const styles = StyleSheet.create({ text: { paddingHorizontal: 16 } });
