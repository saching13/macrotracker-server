import { useEffect, useState, useSyncExternalStore } from 'react';
import { useSession } from '../session';
import { type Library, type SharedRecipe, libraryFor, libraryProblem } from './library';

const none = () => () => undefined;
const zero = () => 0;

/** The signed-in account's view of the shared library; the screen draws again when something in it changes. */
export function useLibrary(): Library | null {
  const { api, signedIn } = useSession();
  const library = api && signedIn ? libraryFor(api) : null;
  useSyncExternalStore(library?.subscribe ?? none, library?.getVersion ?? zero);
  return library;
}

export interface LibraryList {
  /** Null until the first answer. */
  recipes: SharedRecipe[] | null;
  /** What `recipes` is the answer to: while a new search is under way, still the one before. */
  q: string;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** While typing goes on, nothing is asked. */
const TYPING_MS = 300;

/** The shared recipes matching `q`, or with `mine` all of this account's own. */
export function useLibraryList(library: Library | null, q: string, mine = false): LibraryList {
  const [answer, setAnswer] = useState<{ q: string; ids: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const listVersion = library?.getListVersion() ?? 0;

  useEffect(() => {
    if (!library) return;
    const abort = new AbortController();
    setLoading(true);
    setError(null);
    const timer = setTimeout(
      () => {
        library.list({ q, mine }, abort.signal).then(
          (ids) => {
            if (abort.signal.aborted) return;
            setAnswer({ q, ids });
            setLoading(false);
          },
          (e: unknown) => {
            if (abort.signal.aborted) return;
            setError(libraryProblem(e));
            setLoading(false);
          },
        );
      },
      q ? TYPING_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [library, q, mine, listVersion, attempt]);

  return {
    recipes: answer && library ? answer.ids.flatMap((id) => library.get(id) ?? []) : null,
    q: answer?.q ?? '',
    loading,
    error,
    reload: () => setAttempt((n) => n + 1),
  };
}
