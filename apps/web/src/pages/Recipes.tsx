import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../api/client';
import { Icon } from '../components/ui';
import { grams, trim } from '../format';
import {
  AppButton,
  Columns,
  ErrorText,
  ListRow,
  Loading,
  Menu,
  Page,
  SearchField,
  Section,
  Sheet,
} from '../ui';
import { energyText, useEnergyUnit } from './macro/shared';

type Shared = Schemas['SharedRecipe'];

const servingsOf = (r: { servings: number }) => (r.servings > 0 ? r.servings : 1);
const servingsText = (n: number) => `${trim(n)} ${n === 1 ? 'serving' : 'servings'}`;

const libraryQuery = (q: string) => ({
  queryKey: ['library', 'search', q],
  queryFn: () =>
    unwrap(api.GET('/macro/v1/library', { params: { query: { q: q || undefined, limit: 50 } } })),
});

function useLibraryChanged() {
  const qc = useQueryClient();
  return () => Promise.all(['library', 'recipes'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

function useRemoveShared() {
  const changed = useLibraryChanged();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/macro/v1/library/{id}', { params: { path: { id } } })),
    onSuccess: changed,
  });
}

export function RecipesPage() {
  return (
    <Page title="Recipes">
      <Columns>
        <div>
          <YourRecipes />
        </div>
        <div>
          <Library />
        </div>
      </Columns>
    </Page>
  );
}

function YourRecipes() {
  const energy = useEnergyUnit();
  const changed = useLibraryChanged();
  const mine = useQuery({ queryKey: ['recipes'], queryFn: () => unwrap(api.GET('/macro/v1/recipes')) });
  // Not from the list on this page, which is searched and stops at 50.
  const shares = useQuery({
    queryKey: ['library', 'mine'],
    queryFn: () => unwrap(api.GET('/macro/v1/library', { params: { query: { mine: 'true' } } })),
  });
  const share = useMutation({
    mutationFn: (recipe_id: string) => unwrap(api.POST('/macro/v1/library', { body: { recipe_id } })),
    onSuccess: changed,
  });
  const remove = useRemoveShared();
  const sharedAs = new Map(
    (shares.data?.recipes ?? []).flatMap((r) =>
      r.from_recipe_id ? [[r.from_recipe_id, r.id] as const] : [],
    ),
  );
  const busy = share.isPending || remove.isPending;
  if (!mine.data) return mine.error ? <ErrorText error={mine.error} /> : <Loading />;
  return (
    <>
      <ErrorText error={share.error ?? remove.error ?? mine.error ?? shares.error} />
      <Section
        header="Your Recipes"
        footer="Build recipes in the app. Sharing puts a copy in the library for everyone on this server; recipes with INDB foods can’t be shared."
      >
        {mine.data.recipes.map((r) => {
          const shared = sharedAs.get(r.id);
          const state =
            share.isPending && share.variables === r.id
              ? ' · Sharing…'
              : remove.isPending && remove.variables === shared
                ? ' · Removing…'
                : shared
                  ? ' · shared'
                  : '';
          return (
            <ListRow
              key={r.id}
              title={r.name}
              detail={`${energyText(r.total_kcal / servingsOf(r), energy)} per serving · ${servingsText(r.servings)}${state}`}
              trailing={
                <Menu
                  label={`More for ${r.name}`}
                  items={[
                    {
                      label: shared ? 'Update Shared' : 'Share',
                      onPress: () => {
                        if (busy) return;
                        remove.reset();
                        share.mutate(r.id);
                      },
                    },
                    ...(shared
                      ? [
                          {
                            label: 'Remove from Library',
                            destructive: true,
                            onPress: () => {
                              if (busy) return;
                              share.reset();
                              remove.mutate(shared);
                            },
                          },
                        ]
                      : []),
                  ]}
                >
                  <Icon name="more" />
                </Menu>
              }
            />
          );
        })}
        {mine.data.recipes.length === 0 && <ListRow title="No recipes yet" />}
      </Section>
    </>
  );
}

function Library() {
  const energy = useEnergyUnit();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Shared | null>(null);
  const library = useQuery(libraryQuery(q.trim()));
  const recipes = library.data?.recipes;
  return (
    <>
      <SearchField
        label="Search the shared library"
        placeholder="Search the Library"
        value={q}
        onChange={setQ}
      />
      <ErrorText error={library.error} />
      {!recipes && !library.error && <Loading />}
      {recipes && (
        <Section header="Shared Library">
          {recipes.map((r) => (
            <ListRow
              key={r.id}
              testId="shared-recipe"
              title={r.name}
              detail={`${r.mine ? 'Shared by you' : `by ${r.shared_by}`} · ${energyText(
                r.total_kcal / servingsOf(r),
                energy,
              )} per serving${r.added_as ? ' · added' : ''}`}
              onPress={() => setOpen(r)}
            />
          ))}
          {recipes.length === 0 && (
            <ListRow title={q.trim() ? 'No recipes match.' : 'Nobody has shared a recipe yet.'} />
          )}
        </Section>
      )}
      {open && <SharedSheet recipe={open} energy={energy} onClose={() => setOpen(null)} />}
    </>
  );
}

function SharedSheet({ recipe, energy, onClose }: { recipe: Shared; energy: string; onClose: () => void }) {
  const changed = useLibraryChanged();
  const add = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/macro/v1/library/{id}/copy', { params: { path: { id: recipe.id } } })),
    onSuccess: changed,
  });
  const remove = useRemoveShared();
  const s = servingsOf(recipe);
  return (
    <Sheet title={recipe.name} onClose={onClose}>
      <p className="note">
        {recipe.mine ? 'Shared by you' : `Shared by ${recipe.shared_by}`} · {servingsText(recipe.servings)}
        {recipe.total_weight_g ? ` · ${grams(recipe.total_weight_g)}` : ''}
      </p>
      <Section header="Per Serving">
        <ListRow title="Calories" value={energyText(recipe.total_kcal / s, energy)} />
        <ListRow title="Protein" value={grams(recipe.total_protein_g / s)} />
        <ListRow title="Carbs" value={grams(recipe.total_carb_g / s)} />
        <ListRow title="Fat" value={grams(recipe.total_fat_g / s)} />
      </Section>
      <Section header="Ingredients">
        {recipe.ingredients.map((i, n) => (
          <ListRow
            key={`${i.food.id}-${n}`}
            title={i.name}
            value={`${trim(i.quantity)} ${i.food.serving_unit}`}
          />
        ))}
      </Section>
      <ErrorText error={add.error ?? remove.error} />
      {recipe.mine ? (
        <AppButton
          kind="destructive"
          wide
          disabled={remove.isPending}
          onClick={() => remove.mutate(recipe.id, { onSuccess: onClose })}
        >
          Remove from Library
        </AppButton>
      ) : (
        <AppButton
          kind="filled"
          wide
          disabled={add.isPending}
          onClick={() => add.mutate(undefined, { onSuccess: onClose })}
        >
          {add.isPending ? 'Adding…' : recipe.added_as ? 'Add Again' : 'Add to My Recipes'}
        </AppButton>
      )}
    </Sheet>
  );
}
