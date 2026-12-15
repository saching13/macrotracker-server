import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Loading, StackPage } from '../stack-page';
import { Divider } from '../stats/ui/parts';
import { useTheme } from '../theme';
import { Body, Button, Card } from '../ui';
import { useLiveWorkout } from '../workout/provider';
import { gymSummary } from './gyms';

/** The account's gyms: tap one to edit it; the active one is marked. */
export function GymsScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { colors } = useTheme();
  if (!live || !snap?.loaded) return <Loading title="Gyms" />;
  const active = snap.prefs.gymId;
  return (
    <StackPage title="Gyms">
      <Body secondary>
        Each gym’s bars, plates, dumbbells and machines. Targets and warm-ups round to what the active gym can
        load, and sets show how to load the bar.
      </Body>
      {snap.gyms.length ? (
        <View style={{ marginTop: space.l }}>
          <Card>
            {snap.gyms.map((g, i) => (
              <View key={g.id}>
                {i > 0 ? <Divider /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${g.name}${g.id === active ? ', active' : ''}`}
                  testID={`gym-${g.id}`}
                  onPress={() => router.push({ pathname: '/gyms/[id]', params: { id: g.id } })}
                  style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[typography.body, { color: colors.label }]}>{g.name}</Text>
                    <Text style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={1}>
                      {gymSummary(g)}
                    </Text>
                  </View>
                  {g.id === active ? (
                    <Text style={[typography.footnote, { color: colors.carb, fontWeight: '600' }]}>
                      Active
                    </Text>
                  ) : null}
                  <Ionicons name="chevron-forward" size={18} color={colors.tertiaryLabel} />
                </Pressable>
              </View>
            ))}
          </Card>
        </View>
      ) : null}
      <View style={{ marginTop: space.xl }}>
        <Button
          title="Add gym"
          testID="gym-add"
          onPress={() => router.push({ pathname: '/gyms/[id]', params: { id: 'new' } })}
        />
      </View>
    </StackPage>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
});
