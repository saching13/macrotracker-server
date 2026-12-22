import type { Meal } from '@macrotracker/shared/diary';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../api/client';
import { Icon } from '../components/ui';
import { addDays, amountText, dayLabel, today } from '../format';
import { AppButton, Columns, ErrorText, ListRow, Loading, Page, Section } from '../ui';
import { EditEntrySheet, LogFoodSheet, MEAL_NAMES } from './macro/LogFood';
import { Macros } from './macro/Macros';
import { energyText, useEnergyUnit } from './macro/shared';

const MEALS: Meal[] = ['breakfast', 'lunch', 'snack', 'dinner'];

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
          <input
            className="date-field"
            type="date"
            aria-label="Go to date"
            required
            value={date}
            // Empty while it's being typed.
            onChange={(e) => e.target.value && go(e.target.value)}
          />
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
