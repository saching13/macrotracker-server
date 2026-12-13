import { space } from '@macrotracker/design-tokens';
import { View } from 'react-native';
import { Body, Card, Screen } from './ui';

/** A tab that exists before its feature does (the phase that builds it). */
export function Placeholder({
  title,
  comingIn,
  children,
}: {
  title: string;
  comingIn: string;
  children: string;
}) {
  return (
    <Screen title={title}>
      <Card>
        <View style={{ padding: space.l, gap: space.s }}>
          <Body>{children}</Body>
          <Body secondary>Coming in {comingIn}.</Body>
        </View>
      </Card>
    </Screen>
  );
}
