import { ListRow, Loading, Page, Section } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useLiveWorkout } from '../workout/provider';
import { gymSummary } from './gyms';

/** The account's gyms: tap one to edit it; the active one is marked. */
export function GymsScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  if (!live || !snap?.loaded) return <Loading />;
  const open = (id: string) => router.push({ pathname: '/gyms/[id]', params: { id } });
  return (
    <Page>
      <Section footer="Each gym’s bars, plates, dumbbells and machines. Targets and warm-ups round to what the active gym can load, and sets show how to load the bar.">
        {snap.gyms.map((g) => (
          <ListRow
            key={g.id}
            title={g.name}
            subtitle={gymSummary(g)}
            value={g.id === snap.prefs.gymId ? 'Active' : undefined}
            testID={`gym-${g.id}`}
            onPress={() => open(g.id)}
          />
        ))}
        <ListRow title="Add Gym" tone="tint" testID="gym-add" onPress={() => open('new')} />
      </Section>
    </Page>
  );
}
