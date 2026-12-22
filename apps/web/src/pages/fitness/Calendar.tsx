import type { WeekStart } from '@macrotracker/shared/fitness';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { HeatMap } from '../../components/charts';
import { Icon } from '../../components/ui';
import { addDays, today, weekdayLetter, weekdayName } from '../../format';
import { Columns, ErrorText, ListRow, Loading, Page, Reveal, Section } from '../../ui';
import { fmtDate, fmtDuration, fmtMonth, fmtVolume, useUnits, useWeekStart } from './common';
import { dayLabel, heatLevel, monthGrid, monthRange, shiftMonth } from './historyDates';
import { workoutQuery } from './WorkoutDetail';
import './history.css';

type Month = Schemas['FitCalendar'];

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The days trained: a month, a day's workouts, and the last year. */
export function CalendarPage() {
  const date = today();
  const weekStart = useWeekStart();
  const [month, setMonth] = useState(date.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(null);
  const range = monthRange(month);
  const asked = useQuery({
    queryKey: ['fitness', 'calendar', range.from, range.to],
    queryFn: () => unwrap(api.GET('/fitness/v1/calendar', { params: { query: range } })),
  });
  // The month before stays on screen until the new one is there, also when it can't be loaded.
  const [last, setLast] = useState<Month>();
  if (asked.data && asked.data !== last) setLast(asked.data);
  const cal = asked.data ?? last;
  // Not a day pressed in the old month while the new one was on its way.
  const open = cal && selected && selected >= cal.from && selected <= cal.to ? selected : null;

  // After a failure the arrows go on from the month on screen, so the same press tries again.
  const at = asked.isError && cal ? cal.from.slice(0, 7) : month;
  const go = (n: number) => {
    const to = shiftMonth(at, n);
    setSelected(null);
    if (to === month) void asked.refetch();
    else setMonth(to);
  };

  const yearFrom = addDays(date, -364);
  const year = useQuery({
    queryKey: ['fitness', 'calendar', yearFrom, date, weekStart],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/calendar', {
          params: { query: { from: yearFrom, to: date, week_start: weekStart } },
        }),
      ),
  });
  const trained = `${count(year.data?.days.length ?? 0, 'training day')} in the last year`;

  return (
    <Page title="Calendar" back={{ to: '/fitness/workouts', label: 'History' }}>
      <ErrorText error={asked.error ?? year.error} />
      <Columns>
        <div>
          {cal && (
            <MonthCard
              cal={cal}
              today={date}
              weekStart={weekStart}
              last={at >= date.slice(0, 7)}
              onGo={go}
              selected={open}
              onSelect={(d) => setSelected(d === open ? null : d)}
            />
          )}
          {!cal && !asked.error && <Loading label="Loading the month" />}
          {cal && open && (
            <Reveal key={open}>
              <DayWorkouts
                header={dayLabel(open, date)}
                ids={cal.days.find((d) => d.date === open)?.workout_ids ?? []}
              />
            </Reveal>
          )}
        </div>
        <div>
          {(cal || year.data) && (
            <Section>
              <ListRow
                title="Days Trained"
                detail={cal && fmtMonth(cal.from)}
                value={cal && <span data-testid="days-trained">{count(cal.days.length, 'day')}</span>}
              />
              <ListRow
                title="Streak"
                value={year.data && <span data-testid="streak">{count(year.data.streak_weeks, 'week')}</span>}
              />
            </Section>
          )}
          {year.data && (
            <Section header="The Last Year">
              <HeatMap
                from={yearFrom}
                to={date}
                weekStart={weekStart}
                values={new Map(year.data.days.map((d) => [d.date, d.sets]))}
                summary={trained}
              />
              <ListRow title={trained} />
            </Section>
          )}
          {!year.data && !year.error && <Loading label="Loading the last year" />}
        </div>
      </Columns>
    </Page>
  );
}

function MonthCard({
  cal,
  today: date,
  weekStart,
  last,
  onGo,
  selected,
  onSelect,
}: {
  cal: Month;
  today: string;
  weekStart: WeekStart;
  /** At the current month: there's no next one. */
  last: boolean;
  onGo: (n: number) => void;
  selected: string | null;
  onSelect: (date: string) => void;
}) {
  const days = new Map(cal.days.map((d) => [d.date, d]));
  const busiest = Math.max(0, ...cal.days.map((d) => d.sets));
  const weekdays = weekStart === 'mon' ? [1, 2, 3, 4, 5, 6, 7] : [7, 1, 2, 3, 4, 5, 6];
  const name = fmtMonth(cal.from);
  return (
    <div className="list">
      <div className="month">
        <div className="month-head">
          <button type="button" className="icon-button" aria-label="Previous Month" onClick={() => onGo(-1)}>
            <Icon name="back" />
          </button>
          <h2 aria-live="polite">{name}</h2>
          {/* Not `disabled`, which would drop the focus of whoever just pressed it. */}
          <button
            type="button"
            className="icon-button"
            aria-label="Next Month"
            aria-disabled={last}
            onClick={() => !last && onGo(1)}
          >
            <Icon name="forward" />
          </button>
        </div>
        <table className="month-grid" aria-label={name}>
          <thead>
            <tr>
              {weekdays.map((d) => (
                <th key={d} scope="col">
                  <span aria-hidden="true">{weekdayLetter(d)}</span>
                  <span className="visually-hidden">{weekdayName(d)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {monthGrid(cal.from.slice(0, 7), weekStart).map((week, i) => (
              <tr key={i}>
                {week.map((d, n) => {
                  if (!d) return <td key={n} />;
                  const day = days.get(d);
                  const done = day ? count(day.workouts, 'workout') : 'no workout';
                  return (
                    <td key={n}>
                      <button
                        type="button"
                        className={`l${heatLevel(day, busiest)}${d === date ? ' today' : ''}`}
                        aria-label={`${fmtDate(d)}: ${done}`}
                        aria-pressed={d === selected}
                        aria-current={d === date ? 'date' : undefined}
                        onClick={() => onSelect(d)}
                      >
                        {Number(d.slice(8))}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DayWorkouts({ header, ids }: { header: string; ids: string[] }) {
  const units = useUnits();
  const workouts = useQueries({ queries: ids.map(workoutQuery) });
  return (
    <>
      <ErrorText error={workouts.find((w) => w.error)?.error} />
      <Section header={header}>
        {ids.length === 0 && <ListRow title="No workout this day." />}
        {ids.map((id, i) => {
          const w = workouts[i]?.data;
          return (
            <ListRow
              key={id}
              testId="day-workout"
              title={w?.title ?? 'Workout'}
              detail={
                w
                  ? `${w.ended_at ? fmtDuration(w.duration_s) : 'In progress'} · ${fmtVolume(w.volume_kg, units.unit_weight)}`
                  : workouts[i]?.isError
                    ? 'Couldn’t be loaded'
                    : 'Loading…'
              }
              to="/fitness/workouts/$id"
              params={{ id }}
            />
          );
        })}
      </Section>
    </>
  );
}
