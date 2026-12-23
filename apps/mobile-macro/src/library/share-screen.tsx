import {
  AppText,
  ErrorText,
  ListRow,
  Loading,
  MenuRow,
  Page,
  Section,
  confirm,
} from '@macrotracker/native-ui';
import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useRecipes } from '../data/hooks';
import type { Recipe } from '../data/types';
import { useSyncStatus } from '../sync/provider';
import { DataNotice } from '../ui/data-notice';
import { libraryProblem } from './library';
import { TryAgain } from './parts';
import { useLibrary, useLibraryList } from './use-library';

/** One's own recipes, to share, update or take back. */
export function ShareScreen() {
  const recipes = useRecipes();
  const library = useLibrary();
  const mine = useLibraryList(library, '', true);
  const { pending, syncNow } = useSyncStatus();
  const [working, setWorking] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const busy = useRef(false);

  const run = async (id: string, text: string, work: () => Promise<string>) => {
    if (busy.current) return;
    busy.current = true;
    setWorking({ id, text });
    setError(null);
    setDone(null);
    try {
      setDone(await work());
    } catch (e) {
      setError(libraryProblem(e));
      // Most often the recipe just hasn't reached the server.
      syncNow();
    } finally {
      busy.current = false;
      setWorking(null);
    }
  };

  const share = (r: Recipe) => {
    // The server shares its own copy of the recipe, so an edit still on this phone would be left out.
    if (pending > 0) {
      setDone(null);
      setError('Changes on this phone are still syncing. Try again in a moment.');
      syncNow();
      return;
    }
    void run(r.id, 'Sharing…', async () => {
      await library!.share(r.id);
      return `Everyone on this server can see “${r.name}” as it is now.`;
    });
  };
  const remove = async (r: Recipe, sharedId: string) => {
    const ok = await confirm({
      title: `Remove “${r.name}” from the Library?`,
      message: 'It stays in your recipes, and copies people have added stay theirs.',
      action: 'Remove From Library',
      destructive: true,
    });
    if (!ok) return;
    void run(r.id, 'Removing…', async () => {
      await library!.remove(sharedId);
      return `“${r.name}” isn’t shared anymore.`;
    });
  };

  const sharedAs = new Map((mine.recipes ?? []).map((s) => [s.from_recipe_id, s.id]));
  return (
    <>
      {!recipes ? (
        <DataNotice />
      ) : !mine.recipes && !mine.error ? (
        <Loading />
      ) : (
        <Page>
          {mine.error ? <TryAgain problem={mine.error} onRetry={mine.reload} /> : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
          {done ? (
            <AppText variant="footnote" color="secondaryLabel" accessibilityRole="alert" style={styles.note}>
              {done}
            </AppText>
          ) : null}
          {/* Without the list, a shared recipe would look like one that isn't. */}
          {!mine.recipes ? null : recipes.length === 0 ? (
            <Section>
              <ListRow title="You have no recipes yet." />
            </Section>
          ) : (
            <Section
              title="My Recipes"
              footer="Sharing puts a copy in the library for everyone on this server. Your later changes reach it only when you update it."
            >
              {recipes.map((r) => {
                const shared = sharedAs.get(r.id);
                return (
                  <MenuRow
                    key={r.id}
                    title={r.name}
                    value={working?.id === r.id ? working.text : shared ? 'Shared' : undefined}
                    items={
                      shared
                        ? [
                            {
                              key: 'update',
                              title: 'Update Shared Copy',
                              icon: 'swap',
                              disabled: working !== null,
                              onPress: () => share(r),
                            },
                            {
                              key: 'remove',
                              title: 'Remove From Library',
                              icon: 'trash',
                              destructive: true,
                              disabled: working !== null,
                              onPress: () => void remove(r, shared),
                            },
                          ]
                        : [
                            {
                              key: 'share',
                              title: 'Share With Everyone',
                              icon: 'up',
                              disabled: working !== null,
                              onPress: () => share(r),
                            },
                          ]
                    }
                  />
                );
              })}
            </Section>
          )}
        </Page>
      )}
    </>
  );
}

const styles = StyleSheet.create({ note: { paddingHorizontal: 16 } });
