import {
  AppButton,
  AppText,
  ErrorText,
  ListRow,
  Loading,
  Page,
  Section,
  confirm,
} from '@macrotracker/native-ui';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { shown } from '../foods/numbers';
import { MacroSection } from '../foods/nutrition';
import { useSyncStatus } from '../sync/provider';
import { type Library, type SharedRecipe, libraryProblem } from './library';
import { TryAgain, servingsOf, servingsText, sharedBy } from './parts';
import { useLibrary } from './use-library';

/** One shared recipe with its ingredients: add it, or take one's own out of the library. */
export function SharedRecipeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const library = useLibrary();
  const recipe = library?.get(id);
  // Kept on the screen when it's removed, while the screen closes.
  const last = useRef(recipe);
  if (recipe) last.current = recipe;
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const opened = last.current !== undefined;

  useEffect(() => {
    if (!library || opened) return;
    const abort = new AbortController();
    setError(null);
    library.load(id, abort.signal).catch((e: unknown) => {
      if (!abort.signal.aborted) setError(libraryProblem(e));
    });
    return () => abort.abort();
  }, [library, id, opened, attempt]);

  return (
    <>
      {library && last.current ? (
        <Recipe library={library} recipe={last.current} gone={!recipe} />
      ) : error ? (
        <Page>
          <TryAgain problem={error} onRetry={() => setAttempt((n) => n + 1)} />
        </Page>
      ) : (
        <Loading />
      )}
    </>
  );
}

function Recipe({
  library,
  recipe: r,
  gone,
}: {
  library: Library;
  recipe: SharedRecipe;
  /** Taken out of the library since it was opened. */
  gone: boolean;
}) {
  const router = useRouter();
  const { syncNow } = useSyncStatus();
  // Offered only for one added before this was opened: otherwise it would take
  // the place of the button just tapped.
  const [addedBefore] = useState(r.added_as !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const each = 1 / servingsOf(r);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setError(libraryProblem(e));
    } finally {
      setBusy(false);
    }
  };
  const add = () =>
    run(async () => {
      const before = r.added_as;
      const now = await library.add(r.id);
      if (before === now) setNote('You already have this version.');
      // The server wrote it into this account's recipes: sync brings it here.
      syncNow();
    });
  const remove = async () => {
    const ok = await confirm({
      title: `Remove “${r.name}” from the Library?`,
      message: 'It stays in your recipes, and copies people have added stay theirs.',
      action: 'Remove From Library',
      destructive: true,
    });
    if (!ok) return;
    await run(async () => {
      await library.remove(r.id);
      router.back();
    });
  };

  return (
    <>
      <Stack.Screen options={{ title: r.name }} />
      <Page>
        <View style={styles.head}>
          <AppText variant="title2" accessibilityRole="header">
            {r.name}
          </AppText>
          <AppText variant="subheadline" color="secondaryLabel">
            {[sharedBy(r), servingsText(r.servings), r.total_weight_g ? `${shown(r.total_weight_g)} g` : null]
              .filter(Boolean)
              .join(' · ')}
          </AppText>
        </View>
        {error ? <ErrorText>{error}</ErrorText> : null}
        {r.mine ? null : r.added_as ? (
          <View style={styles.part}>
            <Section>
              <ListRow title="Added to My Recipes" selected />
              {addedBefore ? (
                <ListRow
                  title={busy ? 'Adding…' : 'Add Again'}
                  tone="tint"
                  disabled={busy}
                  onPress={() => void add()}
                />
              ) : null}
            </Section>
            {note ? (
              <AppText
                variant="footnote"
                color="secondaryLabel"
                accessibilityRole="alert"
                style={styles.note}
              >
                {note}
              </AppText>
            ) : null}
          </View>
        ) : gone ? null : (
          <AppButton
            title={busy ? 'Adding…' : error ? 'Try Again' : 'Add to My Recipes'}
            disabled={busy}
            onPress={() => void add()}
          />
        )}
        <MacroSection
          title="Per Serving"
          macros={{
            kcal: r.total_kcal * each,
            protein_g: r.total_protein_g * each,
            carb_g: r.total_carb_g * each,
            fat_g: r.total_fat_g * each,
          }}
        />
        <Section title="Ingredients">
          {r.ingredients.map((i, n) => (
            <ListRow
              key={`${i.food.id}-${n}`}
              title={i.name}
              subtitle={i.food.brand ?? undefined}
              value={`${shown(i.quantity)} ${i.food.serving_unit}`}
            />
          ))}
        </Section>
        {r.mine && !gone ? (
          <Section>
            <ListRow
              title="Remove From Library"
              tone="destructive"
              disabled={busy}
              onPress={() => void remove()}
            />
          </Section>
        ) : null}
      </Page>
    </>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 16, gap: 4 },
  part: { gap: 8 },
  note: { paddingHorizontal: 16 },
});
