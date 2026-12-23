# MacroTracker App, Part 1: Diary — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A second iPhone app, `apps/mobile-macro`, that signs in, syncs, and does everything the current app does for the diary, foods and recipes.

**Architecture:** `packages/mobile-core` holds sign-in and the sync engine, generic over a sync domain; Fitness moves onto it, then the new app uses it with the `macro` domain. Food rules (search, Open Food Facts, servings) are ported to `packages/shared`, pure, against fixtures the Flutter app writes. Screens use `packages/native-ui`.

**Tech Stack:** Expo 58, React Native 0.88, expo-router, expo-sqlite with Drizzle, expo-camera, zod, Jest, Maestro.

**Spec:** `docs/superpowers/specs/2026-12-22-macrotracker-app-design.md`. Mockups: canvas "MacroTracker phone app". Reference for behavior: the Flutter app, `github.com/saching13/MacroTracker` main.

## Global Constraints

- Never run node or pnpm on the Linux host: use the `node` service. iOS builds and the simulator run on the Mac.
- `SYNC_SCHEMA` for macro stays 11. New synced columns are `.optional()` in `packages/shared/src/sync/rows.ts`.
- Macro rows travel and are stored as the Flutter app does: 0/1 and JSON text. `app_meta` is keyed by `key`, the rest by `id`.
- USDA and INDB foods, and stars on them, never sync. INDB is never in this repo or the app's bundle.
- App: name `MacroTracker`, scheme `mtmacro`, id `com.macrotracker.macro`. System controls, colors, type and symbols only; title case on buttons, menus and section headers.
- `packages/native-ui` and `packages/mobile-core` hold no routes and nothing named after one app.
- Fitness users stay signed in and keep unsynced changes: its SecureStore keys, database file and migrations don't change.
- Merge to `integration` by squash, never to `main`.

## Review Focus

- A phone goes offline mid-log, or is killed right after Log Foods: every picked food is saved, or none.
- Amounts typed as `1/2`, `1 1/2`, `12,5` or blank: read as meant, or refused with a reason; never logged as 0.
- An old diary entry whose food changed, was hidden, or isn't on this phone: it keeps its name and numbers, and editing only its time leaves its amount and macros exactly as they were.
- The clock passes midnight, or the time zone changes, with the Diary open: "today" and the day a food is logged to are the local date at the moment of logging.
- Open Food Facts is slow, limits us, or answers with a product lacking calories: each says so, and none is called "offline".

## Order

Tasks 1–5 don't depend on each other and run in parallel, each on its own branch and PR. Task 6 needs 1, 2 and 5; tasks 7–9 need 3, 4 and 6; task 10 needs 9.

### Task 1: `packages/mobile-core`

**Files:** Create `packages/mobile-core/{package.json,tsconfig.json,src/**}`. Modify `apps/mobile/src/{session.tsx,sign-in-form.tsx,server-url.ts,sync/*,db/{migrate,client,schema}.ts}`, `apps/mobile/{metro.config.js,jest.resolver.js,package.json}`.

**Interfaces — Produces:**

```ts
interface LocalDomain<T extends string> {
  def: SyncDomainDef<T>;                       // name, tables, row schemas, key column
  tables: Record<T, SQLiteTable>;              // Drizzle tables, property names = wire names
  schemaVersion: number;                       // sent as schema_version
  rowRule?: (table: T, row: WireRow) => string | null;
}
class SqliteStore<T extends string> implements LocalStore<T> { constructor(db: SyncDb, domain: LocalDomain<T>, o: SqliteStoreOptions) }
class SyncEngine<T extends string>             // as today, taking `schemaVersion`
function apiTransport<T extends string>(api: ApiClient, domain: string, timeoutMs?: number): SyncTransport<T>
function migrateDb(db: SyncDb, migrations: BundledMigrations): Promise<void>
const syncTables: { sync_state; sync_outbox; sync_row_revs; sync_rejected }   // Drizzle definitions
function createSync<T extends string>(o: { open: () => Promise<SyncDb>; domain: LocalDomain<T>; held?: HeldWork }):
  { SyncProvider; useSyncStatus; useLocalWrite; useLocalData }
SessionProvider, useSession, SignInForm, normalizeServerUrl
```

- [ ] Move the files with `git mv`, make them generic, and leave thin modules at the old `apps/mobile/src` paths that bind the fitness domain, so no screen and no test changes its imports.
- [ ] Resolve the package's native imports from the app, as `native-ui`'s are, in Metro, Jest and TypeScript.
- [ ] Add `packages/mobile-core` tests with a toy domain that has one `id` table and one `key` table: write → outbox → push; pull skips a pending row; bootstrap pages; reset; another account refused while changes are unsynced. They run in `apps/mobile`'s Jest or their own, whichever needs no second native setup.
- [ ] Run `pnpm lint && pnpm typecheck && pnpm test:unit` and the Android and iOS bundle exports. Expected: Fitness's tests all pass, with no file under `apps/mobile/src/**/__tests__` or `apps/mobile/test` changed; `drizzle-kit generate` in `apps/mobile` reports nothing to migrate.

### Task 2: `archived` and `nutrients`

**Files:** Modify `packages/shared/src/sync/rows.ts`, `apps/api/src/db/schema.ts`, `apps/api/src/services/{data,library}.ts`, `apps/api/test/fixtures/sync-rows.ts`. Create a migration with `make gen-migration NAME=food_archived_nutrients` and `packages/shared/src/nutrients.ts`.

**Interfaces — Produces:** `foods.archived`, `recipes.archived` (0/1, optional, null means 0); `foods.nutrients` (JSON text, optional, ≤ 4,000 characters) holding `{ [NutrientKey]: number }` per the food's `serving_qty`, like its macros.

```ts
const NUTRIENTS: readonly {
  key: NutrientKey;
  name: string;
  unit: 'mg' | 'µg';
  group: 'mineral' | 'vitamin';
  dailyValue: number;
}[];
const LABEL_DAILY_VALUES; // fat 78 g, saturated 20, cholesterol 300 mg, sodium 2300, carbs 275, fiber 28, protein 50
function parseNutrients(json: string | null | undefined): Partial<Record<NutrientKey, number>>; // bad JSON → {}
function scaleNutrients(n, factor): Partial<Record<NutrientKey, number>>;
```

Minerals: calcium 1300 mg, iron 18, magnesium 420, phosphorus 1250, potassium 4700, zinc 11, copper 0.9, manganese 2.3, selenium 55 µg. Vitamins: A 900 µg, C 90 mg, D 20 µg, E 15 mg, K 120 µg, thiamin 1.2 mg, riboflavin 1.3, niacin 16, pantothenic acid 5, B6 1.7, folate 400 µg, B12 2.4 µg.

`NutrientKey`, in that order: `calcium iron magnesium phosphorus potassium zinc copper manganese selenium vitamin_a vitamin_c vitamin_d vitamin_e vitamin_k thiamin riboflavin niacin pantothenic_acid vitamin_b6 folate vitamin_b12`. A nutrient the source doesn't give is left out, never 0.

- [ ] Tests first: a push from a client that omits both columns leaves stored values alone, for insert-over and update; a pull carries them; bad JSON or an unknown key is refused; archived foods and recipes are left out of `/macro/v1/foods/search`, `/foods/recent`, `/recipes`, and the MCP tools over them, while `/macro/v1/day` still names their entries.
- [ ] Implement; `make gen-openapi`; full API tests, the convergence test included.

### Task 3: Food rules in `packages/shared`

**Files:** Create `packages/shared/src/foods/{search,regions,off,servings,amount,emoji}.ts`, their tests, and `fixtures/foods/*.json`.

**Interfaces — Produces:** ports of the Flutter app's `lib/core/foods/{search_query,off_food_lookup_client,food_emoji}.dart`, its region and serving rules, as pure functions:

```ts
function searchTerms(q: string): SearchQuery;
function rankFoods<F extends Searchable>(foods: F[], q: SearchQuery): F[];
function offSearchRequest(q, regions): OffRequest;
function offBarcodeRequest(code): OffRequest; // url + headers, no I/O
function parseOffProduct(json: unknown): OffResult; // { ok: food, nutrients } | { ok: false, missing: string[] }
function offFailure(e: {
  status?: number;
  aborted?: boolean;
  network?: boolean;
}): 'offline' | 'busy' | 'slow' | 'unavailable';
function parseAmount(text: string): { ok: true; value: number } | { ok: false; reason: string };
```

- [ ] Write the fixtures with a Dart test run against the Flutter app in its container (add the test to a branch there; don't merge it): at least 200 search cases over the USDA file, including synonyms, typos and regions, and 30 product answers. Commit the JSON here.
- [ ] Failing tests against the fixtures, then the port. `parseAmount`: `1/2` → 0.5, `1 1/2` → 1.5, `½` → 0.5, `12,5` → 12.5, `1,234.5` → 1234.5; blank, `0`, `-1`, `1/0`, `abc` → refused with a reason.

### Task 4: The USDA file

**Files:** Create `scripts/usda/build.ts` and `apps/mobile-macro/assets/usda_foods.sqlite` with a manifest (source URL, its SHA-256, row count).

- [ ] Rebuild from the FoodData Central SR Legacy JSON, porting the Flutter app's `tools/import_usda.dart`. Ids stay uuid v5 of `usda:fdc:<id>`. Add a `nutrients` column with Task 2's keys.
- [ ] A test compares it with the Flutter app's asset: the same ids, names, servings and macros in every row, nothing missing or extra; spot checks for bananas (potassium 358 mg per 100 g) and whole milk (calcium).

### Task 5: Trial on the simulator

**Files:** a throwaway app outside the repo; the findings go to `docs/superpowers/notes/macro-app-trial.md`.

- [ ] Find out, with a screenshot of each: whether the system search tab can open a full-screen Log Food and return to the tab it came from, and how it's declared in expo-router's native tabs; whether `expo-camera` reads EAN-13 and UPC-A in a Release build (from a picture on the simulator; the camera itself waits for the owner's iPhone); whether the folder picker can open another app's folder under On My iPhone, read a SQLite file and its `-wal`, and list a subfolder; the real name and place of the Flutter app's database, from that app run on the simulator.
- [ ] For each that fails, the fallback to use. Leave the Mac as it was found.

### Task 6: `apps/mobile-macro`: shell, database, sync, Settings

**Files:** Create `apps/mobile-macro/**` on the pattern of `apps/mobile`; make targets `macro-dev`, `macro-export`, `macro-ios`, `macro-e2e-ios`; CI runs its lint, types, tests and export.

**Interfaces — Consumes:** Tasks 1, 2 and 5. **Produces:** `src/db/schema.ts` (every macro table, plus phone-only `reference_foods`, `reference_stars`, `prefs`); `useDiaryDay(date)`, `useFoods()`, `logFoods(items, {date, time})` in one transaction; `src/ui/today.ts` with `useToday()`.

- [ ] Reference foods live in their own table, so sync and reset never touch them; they're copied in on first run, in the background, and replaced when the bundled file's version changes.
- [ ] Two-app test: a client that omits `archived` and `nutrients` and sends to `/v1/sync`, as the Flutter app does, and this store edit one account offline and converge, over the seeds `sync-convergence.test.ts` uses.
- [ ] Sign in, four tabs and the search button, the person button, Settings as in the mockup. Rows for later parts are left out until they work. Server page with Change Server: the same account keeps the phone's data and unsynced changes; another account asks first and gives the number of unsynced changes; Cancel changes nothing.
- [ ] Dashboard shows today's totals only.

### Task 7: Diary

- [ ] The week as rings, the day's totals, and the hourly timeline, 7 AM to 10 PM, stretched to include food outside it. Each hour's + logs at that hour. The current hour is marked and scrolled into view until the user scrolls. Diary Hours from the timeline and Settings.
- [ ] Edit an entry: changing only its time never touches amount or macros; changing its amount scales the entry's own saved macros. Swipe to delete, with Undo. Date menu. Leaving the Diary returns it to today.

### Task 8: Log Food, Amount, Barcode

- [ ] Log Food with Recent, Favorites, Recipes and My Foods, phone results before online ones, the bar of picked foods, and a question before closing with foods picked. All of them are saved at one time, in one transaction.
- [ ] Amount as one scrolling page with every nutrient, and the keypad over it. Quick Add. Barcode with Enter Number, not found → New Food with the number filled in, incomplete label → what's missing.

### Task 9: Foods, recipes, the shared library

- [ ] Food and recipe editors, create, edit and hide. The same food twice in a recipe is allowed. A recipe's nutrients add up its ingredients'. Browse, copy, share and remove in the server's library.

### Task 10: Move From the Old App, end-to-end tests, screenshots

- [ ] Pick the folder, copy the database and its `-wal`, compare with the account, then copy INDB foods and stars. Nothing in the folder changes; a second run adds nothing. A schema other than 11 is refused with the reason.
- [ ] Maestro on the simulator: sign in, log by search, by barcode number and by Quick Add, edit, delete, Change Server. Screenshots of every screen in light, dark, the largest text and more contrast, each one looked at.
- [ ] `CLAUDE.md` and `docs/mobile-install.md` cover the new app.

## Found while building

- Task 6: hide archived foods before calling `searchFoods` / `rankFoods`. The USDA manifest's `sha256` is the bundled file's version.
- Everyone: the trial's notes, with working code, are in `docs/superpowers/notes/macro-app-trial.md`; the app's own map is `apps/mobile-macro/README.md`.
- Task 8: focus Log Food's search bar on `transitionEnd` (`autoFocus` is Android only), and don't set `disableAutomaticSearchActivation`. The barcode button goes in Log Food's navigation bar: iOS puts its own X beside the focused field.
- Task 8: iOS reports a UPC-A code as 12 digits with type `ean13`. Never branch on the type; look up every form (`useFoodByBarcode`, `barcodeForms`). No camera, not asked yet and denied all look like an empty box: decide from `useCameraPermissions()` and show the camera only once `granted`. Enter Number is always on the screen (the simulator has no other way in). Maestro grants every permission at launch unless told `permissions: {camera: unset}`.
- Task 10: the old app's database is `Documents/macro_tracker.sqlite`, schema 11 in `user_version`; photos are in `Documents/progress_photos/`. Pick the folder with expo-file-system's `Directory.pickDirectoryAsync()` (cancel rejects with `ERR_FILE_PICKING_CANCELLED`), not expo-document-picker. The picked folder is called `Documents`, so check that the database is in it. Copy a `-wal` if there is one, without requiring it (without it the newest rows are silently missing); a `-journal` means a write was cut short: ask to open and close the old app. Access after a restart wasn't tested, so copy everything at once.
- Task 8: Open Food Facts' search answers have the label's numbers but no minerals or vitamins. When a search result is opened, show it at once and fetch the product by its barcode for the rest; without an answer, log it as it is. Numbers from search are rounded floats (`4.80000019`): round to 2 decimals when saving. Pass the phone's decimal separator to `parseAmount`. A barcode's 404 is read with `parseOffProduct`.
- Task 9: "Eggplant" gets an egg and "Barley" a chocolate bar in `foodEmoji`; give them their own, as a deliberate difference.
