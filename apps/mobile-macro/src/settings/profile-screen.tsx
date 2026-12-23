import { ErrorText, HeaderActions, ListRow, Page, PickerRow, Section } from '@macrotracker/native-ui';
import { type plan, units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { SyncNotice } from '../dashboard/sync-notice';
import type { ProfileChange } from '../data/plan-actions';
import { usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { messageOf } from '../log/logging';
import { useUnsavedChanges } from '../navigation/unsaved';
import type { Option } from '../plan/options';
import { BirthDateRow } from '../setup/birth-date-row';
import { ACTIVITIES, SEXES } from '../setup/choices';
import { HeightWheels } from '../setup/height-wheels';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { useToday } from '../ui/today';

/** Settings › Profile: what the starting estimate is worked out from. */
export function ProfileScreen() {
  const router = useRouter();
  const view = usePlan();
  if (!view) return <DataNotice />;
  if (!view.synced) {
    return (
      <Page>
        <Section>
          <SyncNotice />
        </Section>
      </Page>
    );
  }
  if (!view.profile) {
    return (
      <Page>
        <Section>
          <ListRow title="Set Up Your Plan" tone="tint" onPress={() => router.navigate('/setup')} />
        </Section>
      </Page>
    );
  }
  return <Form profile={view.profile} />;
}

const choices = <T extends string>(options: readonly Option<T>[]) =>
  options.map((o) => ({ value: o.value, label: o.title }));
const SEX = choices(SEXES);
const ACTIVITY = choices(ACTIVITIES);

function Form({ profile }: { profile: plan.ProfileRow }) {
  const router = useRouter();
  const today = useToday();
  const { saveProfile } = useActions();
  // Only what was changed here, so the rest stays as stored, or as another device changes it meanwhile.
  const [changes, setChanges] = useState<ProfileChange>({});
  const [turning, setTurning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const shown = { ...profile, ...changes };
  const dirty = (Object.keys(changes) as (keyof ProfileChange)[]).some((k) => changes[k] !== profile[k]);
  const leave = useUnsavedChanges(dirty && !busy);
  useAnnounce(error);

  const set = (change: ProfileChange) => {
    setError(null);
    setChanges((now) => ({ ...now, ...change }));
  };
  const save = async () => {
    // A second tap can come before the first one's change is drawn.
    if (!dirty || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await saveProfile(changes);
      leave(() => (router.canGoBack() ? router.back() : router.replace('/settings')));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
      saving.current = false;
    }
  };

  /** What another app stored may not be one of the choices. */
  const picked = <T extends string>(options: readonly { value: T; label: string }[], value: string) => {
    const found = options.find((o) => o.value === value);
    return found ? { value: found.value } : { value: null, valueLabel: 'Not Set' };
  };

  return (
    <>
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: busy || !dirty, onPress: () => void save() }]}
      />
      <Page>
        <ErrorText>{error}</ErrorText>
        <Section footer="This only changes the starting estimate. Your goal, program and today’s targets stay as they are.">
          <PickerRow title="Sex" {...picked(SEX, shown.sex)} choices={SEX} onChange={(sex) => set({ sex })} />
          <BirthDateRow
            date={shown.birth_date}
            today={today}
            onChange={(birth_date) => set({ birth_date })}
          />
          <ListRow
            title="Height"
            value={units.formatHeight(shown.height_cm, profile.unit_mass)}
            onPress={() => setTurning((open) => !open)}
            accessory={null}
          />
          {turning ? (
            <HeightWheels
              cm={shown.height_cm}
              unitMass={profile.unit_mass}
              onChange={(height_cm) => set({ height_cm })}
            />
          ) : null}
          <PickerRow
            title="Activity"
            {...picked(ACTIVITY, shown.activity_seed)}
            choices={ACTIVITY}
            onChange={(activity_seed) => set({ activity_seed })}
          />
        </Section>
      </Page>
    </>
  );
}
