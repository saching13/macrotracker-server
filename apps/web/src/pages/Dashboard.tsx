import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../api/client';
import { TrendChart } from '../components/TrendChart';
import { Icon } from '../components/ui';
import { formatEnergyNumber, formatWeight, today, weekdayLetter, weekdayName } from '../format';
import { AppButton, Columns, ErrorText, ListRow, Loading, Page, Section, Sheet } from '../ui';
import { LogFoodSheet } from './macro/LogFood';
import { Macros } from './macro/Macros';
import { energyText } from './macro/shared';

type Status = Schemas['Status'];

export function DashboardPage() {
  const date = today();
  const status = useQuery({
    queryKey: ['status', date],
    queryFn: () => unwrap(api.GET('/macro/v1/status', { params: { query: { today: date } } })),
  });
  const [open, setOpen] = useState<'check-in' | 'log' | null>(null);
  const close = () => setOpen(null);
  const s = status.data;
  const energy = s?.profile?.unit_energy ?? 'kcal';
  return (
    <Page
      title="Dashboard"
      actions={
        <AppButton kind="filled" onClick={() => setOpen('log')}>
          <Icon name="add" />
          Log Food
        </AppButton>
      }
    >
      <ErrorText error={status.error} />
      {!s && !status.error && <Loading />}
      {s && (
        <Columns>
          <div>
            {!s.profile && (
              <Section footer="Set up your profile and plan in the MacroTracker app; it syncs here.">
                <ListRow title="No profile yet" />
              </Section>
            )}
            <Section header="Today">
              <Macros totals={s.today_totals} targets={s.today_targets} energy={energy} />
              <ListRow title="Open the Diary" to="/macro/diary" />
            </Section>
            {s.week && (
              <Section header="This Week’s Targets">
                <Week days={s.week} energy={energy} today={weekdayOf(date)} />
              </Section>
            )}
            {s.check_in && (
              <Section header="Check-In">
                <ListRow
                  title={
                    s.check_in.is_due
                      ? 'Your weekly check-in is due'
                      : s.check_in.days_until === 1
                        ? 'Next check-in tomorrow'
                        : `Next check-in in ${s.check_in.days_until} days`
                  }
                  trailing={
                    (s.check_in.is_due || s.check_in.can_check_in_early) && (
                      <AppButton onClick={() => setOpen('check-in')}>Check In</AppButton>
                    )
                  }
                />
              </Section>
            )}
          </div>
          <div>{s.estimate && <Estimate status={s} energy={energy} />}</div>
        </Columns>
      )}
      {open === 'log' && <LogFoodSheet date={date} onClose={close} />}
      {open === 'check-in' && <CheckInSheet date={date} energy={energy} onClose={close} />}
    </Page>
  );
}

function Estimate({ status: s, energy }: { status: Status; energy: string }) {
  const unit = s.profile?.unit_mass ?? 'kg';
  return (
    <Section
      header="Weight and Expenditure"
      footer={
        s.estimate!.data_driven
          ? 'Expenditure is estimated from your logged food and weight.'
          : 'Expenditure still leans on the starting formula; it learns from a few weeks of logging.'
      }
    >
      <ListRow title="Trend weight" value={formatWeight(s.estimate!.trend_weight_kg, unit)} />
      {s.trend.length > 1 && <TrendChart points={s.trend} unit={unit} />}
      <ListRow title="Expenditure" value={energyText(s.estimate!.expenditure_kcal, energy)} />
    </Section>
  );
}

/** 1 for Monday to 7 for Sunday. */
const weekdayOf = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** A week of targets: seven columns, or a row a day where those wouldn't fit. */
function Week({
  days,
  energy,
  today,
  protein,
}: {
  days: NonNullable<Status['week']>;
  energy: string;
  today?: number;
  protein?: boolean;
}) {
  return (
    <div className="week-box">
      <div className="week-row">
        {days.map((d) => (
          <div key={d.weekday ?? 0} className={today != null && today === d.weekday ? 'today' : undefined}>
            <span className="letter" aria-hidden="true">
              {weekdayLetter(d.weekday ?? 1)}
            </span>
            <span className="name">{weekdayName(d.weekday ?? 1)}</span>
            <span>{formatEnergyNumber(d.kcal, energy)}</span>
            {protein && <span className="secondary">{Math.round(d.protein_g)} g</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function CheckInSheet({ date, energy, onClose }: { date: string; energy: string; onClose: () => void }) {
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['check-in', date],
    queryFn: () => unwrap(api.GET('/macro/v1/check-in', { params: { query: { today: date } } })),
  });
  const accept = useMutation({
    mutationFn: () => unwrap(api.POST('/macro/v1/check-in', { body: { today: date } })),
    onSuccess: (status: Status) => {
      qc.setQueryData(['status', date], status);
      void qc.invalidateQueries({ queryKey: ['day'] });
      // Not now: the sheet still showing it is about to close.
      void qc.invalidateQueries({ queryKey: ['check-in'], refetchType: 'none' });
    },
  });
  const p = preview.data;
  return (
    <Sheet title="Weekly Check-In" onClose={onClose}>
      <ErrorText error={preview.error} />
      {!p && !preview.error && <Loading label="Working out your week" />}
      {p && (
        <>
          <Section>
            <ListRow
              title="Expenditure"
              detail={
                p.previous_expenditure_kcal != null
                  ? `Was ${energyText(p.previous_expenditure_kcal, energy)}`
                  : undefined
              }
              value={energyText(p.expenditure_kcal, energy)}
            />
            <ListRow title="Days Logged" value={`${p.logged_days} of 7`} />
            <ListRow title="Weigh-Ins" value={p.weigh_ins} />
          </Section>
          <Section header="New Targets" footer="Calories, with protein below.">
            <Week days={p.week} energy={energy} protein />
          </Section>
          <ErrorText error={accept.error} />
          <AppButton
            kind="filled"
            wide
            disabled={accept.isPending}
            onClick={() => accept.mutate(undefined, { onSuccess: onClose })}
          >
            {accept.isPending ? 'Saving…' : 'Use These Targets'}
          </AppButton>
        </>
      )}
    </Sheet>
  );
}
