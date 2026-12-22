import type { Meal } from '@macrotracker/shared/diary';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { api, type Schemas, unwrap } from '../api/client';
import { Icon } from '../components/ui';
import { addDays, amountText, dayLabel, today } from '../format';
import { AppButton, Columns, ErrorText, ListRow, Loading, Page, Section } from '../ui';
import { EditEntrySheet, LogFoodSheet, MEAL_NAMES } from './macro/LogFood';
import { Macros } from './macro/Macros';
import { energyText, useEnergyUnit } from './macro/shared';

const MEALS: Meal[] = ['breakfast', 'lunch', 'snack', 'dinner'];

const FIRST_DAY = '1900-01-01';
const LAST_DAY = '2200-12-31';

/**
 * The day, to change. A date picked from the calendar opens at once. A typed
 * one waits for Enter or for leaving the field: on the way, every key can make
 * some date (2026 passes through the year 2), or none.
 */
function DateField({ date, onGo }: { date: string; onGo: (date: string) => void }) {
  const [draft, setDraft] = useState(date);
  const [shown, setShown] = useState(date);
  const typing = useRef(false);
  if (shown !== date) {
    setShown(date);
    setDraft(date);
  }
  const commit = (d: string) => {
    typing.current = false;
    if (d < FIRST_DAY || d > LAST_DAY || d.length !== FIRST_DAY.length) setDraft(date);
    else if (d !== date) onGo(d);
  };
  return (
    <input
      className="date-field"
      type="date"
      aria-label="Go to date"
      required
      min={FIRST_DAY}
      max={LAST_DAY}
      value={draft}
      onPointerDown={() => (typing.current = false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit(draft);
        else if (e.key !== 'Tab') typing.current = true;
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        if (!typing.current && e.target.value) commit(e.target.value);
      }}
      onBlur={() => commit(draft)}
    />
  );
}

export function DiaryPage() {
  const { date: param } = useSearch({ from: '/macro/diary' });
  const date = param ?? today();
  const navigate = useNavigate();
  const energy = useEnergyUnit();
  const day = useQuery({
    queryKey: ['day', date],
    queryFn: () => unwrap(api.GET('/macro/v1/day', { params: { query: { date } } })),
  });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Schemas['Entry'] | null>(null);
  const go = (d: string) =>
    void navigate({ to: '/macro/diary', search: { date: d === today() ? undefined : d } });
  const d = day.data;

  return (
    <Page
      title={dayLabel(date)}
      actions={
        <>
          <button
            className="icon-button"
            type="button"
            aria-label="Previous day"
            onClick={() => go(addDays(date, -1))}
          >
            <Icon name="back" />
          </button>
          <DateField date={date} onGo={go} />
          <button
            className="icon-button"
            type="button"
            aria-label="Next day"
            onClick={() => go(addDays(date, 1))}
          >
            <Icon name="forward" />
          </button>
          {date !== today() && <AppButton onClick={() => go(today())}>Today</AppButton>}
          <AppButton kind="filled" onClick={() => setAdding(true)}>
            <Icon name="add" />
            Log Food
          </AppButton>
        </>
      }
    >
      <ErrorText error={day.error} />
      {!d && !day.error && <Loading />}
      {d && (
        <Columns asideFirst>
          <div>
            <Section
              header="Totals"
              footer={d.partial ? 'Marked as partly logged: left out of your expenditure.' : undefined}
            >
              <Macros totals={d.totals} targets={d.targets} energy={energy} />
            </Section>
          </div>
          <div>
            {MEALS.map((meal) => {
              const entries = d.entries.filter((e) => e.meal === meal);
              if (entries.length === 0) return null;
              return (
                <Section key={meal} header={MEAL_NAMES[meal]}>
                  {entries.map((e) => (
                    <ListRow
                      key={e.id}
                      testId="entry"
                      title={e.name}
                      detail={`${e.food_id || e.recipe_id ? amountText(e) : 'Quick add'}${e.time ? ` · ${e.time}` : ''}`}
                      value={energyText(e.kcal, energy)}
                      onPress={() => setEditing(e)}
                    />
                  ))}
                </Section>
              );
            })}
            {d.entries.length === 0 && <p className="note">Nothing logged on this day.</p>}
          </div>
        </Columns>
      )}
      {adding && <LogFoodSheet date={date} onClose={() => setAdding(false)} />}
      {editing && <EditEntrySheet entry={editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}
