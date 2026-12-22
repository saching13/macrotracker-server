import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '../api/client';
import { Columns, ErrorText, ListRow, Loading, Page, PickerRow, Section } from '../ui';
import { useFitnessEnabled } from './fitness/common';
import { AccountSection } from './settings/Account';

/** Nutrition's settings: its units, and the account. */
export function SettingsPage() {
  const fitness = useFitnessEnabled();
  return (
    <Page title="Settings">
      <Columns>
        <div>
          <Units />
          {fitness && (
            <Section>
              <ListRow title="Open Fitness" to="/fitness" />
            </Section>
          )}
        </div>
        <div>
          <AccountSection />
        </div>
      </Columns>
    </Page>
  );
}

function Units() {
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: ['profile'], queryFn: () => unwrap(api.GET('/macro/v1/profile')) });
  const set = useMutation({
    mutationFn: (b: { unit_mass?: 'kg' | 'lb'; unit_energy?: 'kcal' | 'kj' }) =>
      unwrap(api.PATCH('/macro/v1/profile', { body: b })),
    onSuccess: () => qc.invalidateQueries(),
  });
  if (profile.isPending) return <Loading />;
  if (profile.isError) return <ErrorText error={profile.error} />;
  // A new account has no profile until the phone app sets one up.
  const p = profile.data.profile;
  if (!p) return null;
  return (
    <>
      <Section
        header="Units"
        footer="Changes how values are shown here and on your phones. History stays in kg and kcal."
      >
        <PickerRow
          title="Weight and Height"
          value={p.unit_mass as 'kg' | 'lb'}
          options={[
            { value: 'kg', label: 'kg, cm' },
            { value: 'lb', label: 'lb, ft' },
          ]}
          onChange={(unit_mass) => set.mutate({ unit_mass })}
        />
        <PickerRow
          title="Energy"
          value={p.unit_energy as 'kcal' | 'kj'}
          options={[
            { value: 'kcal', label: 'kcal' },
            { value: 'kj', label: 'kJ' },
          ]}
          onChange={(unit_energy) => set.mutate({ unit_energy })}
        />
      </Section>
      <ErrorText error={set.error} />
    </>
  );
}
