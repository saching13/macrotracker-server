import { type ApiClient, ApiError, type Schemas, unwrap } from '@macrotracker/api-client';

export type SharedRecipe = Schemas['SharedRecipe'];

/** No answer in this long counts as no connection. */
const TIMEOUT_MS = 20_000;

/** The most the server lists at once; searching finds the rest. */
export const LIST_LIMIT = 100;

/**
 * The server's shared library, as this phone has seen it. It isn't synced or
 * kept: every list is asked for. What's been seen is remembered while signed
 * in, so the screens agree at once about a recipe that was added or removed.
 */
export class Library {
  private readonly seen = new Map<string, SharedRecipe>();
  private readonly listeners = new Set<() => void>();
  private readonly adding = new Map<string, Promise<string>>();
  /** Changes with anything seen. */
  version = 0;
  /** Changes when a recipe joined the library, so a list has to be asked for again. */
  listVersion = 0;

  constructor(private readonly api: ApiClient) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getVersion = () => this.version;
  getListVersion = () => this.listVersion;
  private changed(): void {
    this.version++;
    for (const l of [...this.listeners]) l();
  }

  get = (id: string): SharedRecipe | undefined => this.seen.get(id);

  /** The ids of the shared recipes matching `q`, or of all of this account's own. */
  async list(o: { q?: string; mine?: boolean }, signal?: AbortSignal): Promise<string[]> {
    const query = o.mine ? { mine: 'true' as const } : { limit: LIST_LIMIT, ...(o.q ? { q: o.q } : {}) };
    const { recipes } = await this.call(
      (s) => this.api.GET('/macro/v1/library', { params: { query }, signal: s }),
      signal,
    );
    for (const r of recipes) this.seen.set(r.id, r);
    this.changed();
    return recipes.map((r) => r.id);
  }

  async load(id: string, signal?: AbortSignal): Promise<void> {
    const recipe = await this.gone(
      id,
      (s) => this.api.GET('/macro/v1/library/{id}', { params: { path: { id } }, signal: s }),
      signal,
    );
    this.seen.set(id, recipe);
    this.changed();
  }

  /**
   * Copies it into this account's recipes; sync brings it here. Returns the
   * new recipe's id. Asked again before the answer, it's still one copy.
   */
  add(id: string): Promise<string> {
    const now = this.adding.get(id);
    if (now) return now;
    const copy = this.gone(id, (s) =>
      this.api.POST('/macro/v1/library/{id}/copy', { params: { path: { id } }, signal: s }),
    )
      .then(({ recipe_id }) => {
        const r = this.seen.get(id);
        if (r) this.seen.set(id, { ...r, added_as: recipe_id });
        this.changed();
        return recipe_id;
      })
      .finally(() => this.adding.delete(id));
    this.adding.set(id, copy);
    return copy;
  }

  /** Shares one of this account's recipes, or brings its shared copy up to date. */
  async share(recipeId: string): Promise<SharedRecipe> {
    const shared = await this.call((s) =>
      this.api.POST('/macro/v1/library', { body: { recipe_id: recipeId }, signal: s }),
    );
    this.seen.set(shared.id, shared);
    this.listVersion++;
    this.changed();
    return shared;
  }

  /** Takes a recipe this account shared out of the library. */
  async remove(id: string): Promise<void> {
    try {
      await this.call((s) =>
        this.api.DELETE('/macro/v1/library/{id}', { params: { path: { id } }, signal: s }),
      );
    } catch (e) {
      // Gone already, which is what was wanted.
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
    this.seen.delete(id);
    this.changed();
  }

  /** `call` for one recipe: when it's no longer in the library, the lists lose it too. */
  private async gone<T>(id: string, send: Send<T>, signal?: AbortSignal): Promise<T> {
    try {
      return await this.call(send, signal);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        this.seen.delete(id);
        this.changed();
      }
      throw e;
    }
  }

  private async call<T>(send: Send<T>, outer?: AbortSignal): Promise<T> {
    const abort = new AbortController();
    const stop = () => abort.abort();
    const timer = setTimeout(stop, TIMEOUT_MS);
    outer?.addEventListener('abort', stop);
    try {
      return await unwrap(send(abort.signal));
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
    }
  }
}

type Send<T> = (signal: AbortSignal) => Promise<{ data?: T; error?: unknown; response: Response }>;

/** Why a call failed, as a sentence to show. */
export function libraryProblem(e: unknown): string {
  if (!(e instanceof ApiError)) {
    return 'Your server can’t be reached. The shared library needs a connection.';
  }
  switch (e.code) {
    case 'shared_recipe_not_found':
      return 'This recipe isn’t in the library anymore.';
    case 'recipe_not_found':
      return 'This recipe hasn’t synced to the server yet. Try again in a moment.';
    case 'not_shareable':
      return 'Some ingredients aren’t on the server, so this recipe can’t be shared. Foods from the Indian recipe collection never can be; your own foods can once they’ve synced.';
  }
  if (e.status === 429) return 'The server is busy. Try again in a moment.';
  if (e.status >= 500) return `The server had a problem (${e.status}). Try again in a moment.`;
  return /[.!?]$/.test(e.message) ? e.message : `${e.message}.`;
}

const libraries = new WeakMap<ApiClient, Library>();
/** One for each sign-in, as the client is, so another account never sees this one's. */
export function libraryFor(api: ApiClient): Library {
  let library = libraries.get(api);
  if (!library) libraries.set(api, (library = new Library(api)));
  return library;
}
