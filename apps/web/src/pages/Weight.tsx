import { displayToKg, kgToDisplay, massLabel } from '@macrotracker/shared/units';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../api/client';
import { TrendChart } from '../components/TrendChart';
import { addDays, dayLabel, formatWeight, today } from '../format';
import { AppButton, Columns, ErrorText, FieldRow, ListRow, Loading, Page, Section } from '../ui';
import { parseNumber, useProfile } from './macro/shared';

export function WeightPage() {
  const qc = useQueryClient();
  const date = today();
  const from = addDays(date, -59);
  const unit = useProfile()?.unit_mass ?? 'kg';
  const weights = useQuery({
    queryKey: ['weights', from, date],
    queryFn: () => unwrap(api.GET('/macro/v1/weights', { params: { query: { from, to: date } } })),
  });
  const status = useQuery({
    queryKey: ['status', date],
    queryFn: () => unwrap(api.GET('/macro/v1/status', { params: { query: { today: date } } })),
  });
  const [value, setValue] = useState('');
  const [day, setDay] = useState(date);
  const refresh = () =>
    Promise.all(['weights', 'status', 'check-in'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const n = parseNumber(value);
  const ok = Number.isFinite(n) && n > 0 && day !== '';
  const add = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/macro/v1/weights', { body: { date: day, weight_kg: displayToKg(n, unit) } })),
    onSuccess: async () => {
      setValue('');
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/macro/v1/weights/{id}', { params: { path: { id } } })),
    onSuccess: refresh,
  });
  const estimate = status.data?.estimate;
  const shown = weights.data && [...weights.data.weights].reverse();

  return (
    <Page title="Weight">
      <Columns>
        <div>
          {estimate && (
            <Section header="Trend">
              <ListRow title="Trend weight" value={formatWeight(estimate.trend_weight_kg, unit)} />
              {status.data!.trend.length > 1 && <TrendChart points={status.data!.trend} unit={unit} />}
            </Section>
          )}
          <form
            className="page-body"
            onSubmit={(e) => {
              e.preventDefault();
              if (ok && !add.isPending) add.mutate();
            }}
          >
            <Section header="Log a Weigh-In">
              <FieldRow
                label="Day"
                type="date"
                max={date}
                required
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
              <FieldRow
                label="Weight"
                aria-label={`Weight (${massLabel(unit)})`}
                suffix={massLabel(unit)}
                placeholder="0"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </Section>
            <ErrorText error={add.error} />
            <AppButton kind="filled" type="submit" wide disabled={!ok || add.isPending}>
              Add Weigh-In
            </AppButton>
          </form>
        </div>
        <div>
          <ErrorText error={remove.error ?? weights.error ?? status.error} />
          {!shown && !weights.error && <Loading />}
          {shown && (
            <Section header="Last 60 Days">
              {shown.map((w) => (
                <ListRow
                  key={w.id}
                  title={dayLabel(w.date)}
                  value={`${kgToDisplay(w.weight_kg, unit).toFixed(1)} ${massLabel(unit)}`}
                  trailing={
                    <AppButton
                      kind="delete"
                      aria-label={`Delete the weigh-in on ${dayLabel(w.date)}`}
                      onClick={() => remove.mutate(w.id)}
                    >
                      Delete
                    </AppButton>
                  }
                />
              ))}
              {shown.length === 0 && <ListRow title="No weigh-ins yet" />}
            </Section>
          )}
        </div>
      </Columns>
    </Page>
  );
}
