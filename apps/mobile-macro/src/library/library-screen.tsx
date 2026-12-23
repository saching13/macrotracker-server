import {
  AppText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  SearchField,
  Section,
} from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { routes } from '../navigation/routes';
import { useEnergy } from '../ui/energy';
import { LIST_LIMIT } from './library';
import { TryAgain, perServing, sharedBy } from './parts';
import { useLibrary, useLibraryList } from './use-library';

/** The recipes people on this server have shared, to look through and add. */
export function LibraryScreen() {
  const router = useRouter();
  const library = useLibrary();
  const energy = useEnergy();
  const [query, setQuery] = useState('');
  const q = query.trim();
  const { recipes, q: answered, loading, error, reload } = useLibraryList(library, q);
  // An older search's recipes would pass for this one's.
  const shown = error && answered !== q ? null : recipes;
  return (
    <>
      <HeaderActions
        placement="left"
        actions={[
          {
            icon: 'close',
            label: 'Close',
            onPress: () => (router.canGoBack() ? router.back() : router.replace('/')),
          },
        ]}
      />
      <SearchField placeholder="Recipes and People" onChange={setQuery} />
      {!shown && !error ? (
        <Loading />
      ) : (
        <Page refreshing={false} onRefresh={reload}>
          <Section>
            <ListRow title="Share a Recipe" tone="tint" onPress={() => router.navigate('/library/share')} />
          </Section>
          {error ? <TryAgain problem={error} onRetry={reload} /> : null}
          {loading && shown && answered !== q ? (
            <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
              Searching…
            </AppText>
          ) : null}
          {shown && shown.length > 0 ? (
            <Section
              title="Recipes"
              footer={
                shown.length >= LIST_LIMIT
                  ? `The first ${LIST_LIMIT} are here. Search to find the others.`
                  : 'Everyone on this server sees these. Adding one makes a copy of your own.'
              }
            >
              {shown.map((r) => (
                <ListRow
                  key={r.id}
                  title={r.name}
                  subtitle={[sharedBy(r), perServing(r, energy), r.added_as ? 'Added' : null]
                    .filter(Boolean)
                    .join(' · ')}
                  onPress={() => router.navigate(routes.sharedRecipe(r.id))}
                />
              ))}
            </Section>
          ) : null}
          {shown && shown.length === 0 ? (
            <Section>
              <ListRow title={answered ? 'No recipes match.' : 'Nobody has shared a recipe yet.'} />
            </Section>
          ) : null}
        </Page>
      )}
    </>
  );
}

const styles = StyleSheet.create({ note: { paddingHorizontal: 16 } });
