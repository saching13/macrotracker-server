# MacroTracker App, Part 3: Body — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `apps/mobile-macro` has measurements, progress photos, Compare and Insights, and copies the old app's photos.

**Architecture:** Measurements and Insights are pure rules in `packages/shared`, checked against the old app's own answers, over the diary's synced rows. Fitness's photo code moves to a new package, `packages/mobile-photos`, that both apps use. In this app the photo rows live in a second database with a second, small sync of the Fitness domain that holds only `fit_progress_photos`.

**Tech Stack:** as part 2, plus what Fitness already uses: `expo-image-picker` 58.0.10, `expo-image-manipulator` 58.0.16, and `expo-sharing` (the version Expo 58 pins) with `react-native-view-shot` for sharing a comparison. If view-shot doesn't build with RN 0.88, draw the picture with `expo-image-manipulator` and say so.

**Spec:** `docs/superpowers/specs/2026-12-22-macrotracker-app-design.md` (Body, Insights, Photos, The switch). Mockups: canvas "MacroTracker phone app". Behavior: the Flutter app at `b0977e5`, checked out read-only in `~/mt-worktrees/flutter-src`: `lib/core/{insights,models/body_metrics.dart,db}`, `lib/features/{body_metrics,insights}`.

## Global Constraints

- Parts 1 and 2's constraints hold: Docker only for tools; macro's `SYNC_SCHEMA` stays 11 and Fitness's stays as it is, no column added; rows stored in wire form; system controls, colors, type and symbols; title case on buttons, menus and headers; 44-point targets; stacked at large text; charts are one element for screen readers; American English; no other app named or imitated; squash merge to `integration`, never `main`.
- **Photos are private.** They never reach logs, error messages, analytics or MCP. Metadata is stripped on the phone (`stripPhotoMetadata`) before hashing, storing or uploading, the old app's photos too. No real photo in tests, fixtures, screenshots or docs: generate plain images.
- **No photo is lost.** The old app's folder is only read. A photo that isn't on the server yet counts as unsynced work wherever the app says what would be lost.
- Fitness's behavior, storage prefix, database, migrations and photo folder don't change, and its tests pass with only import paths edited.
- `packages/native-ui`, `packages/mobile-core` and `packages/mobile-photos` have no routes. `mobile-photos` knows nothing of workouts or diaries: a screen gets its rows, dates and links as props.
- **It must work with the server that is live now**, which doesn't know `tables` (Task 3). Deploying is the owner's decision and nothing waits for it.
- Values are stored in cm, kg and %. A field nobody changed keeps its stored value. Every write that can fail says why where the person is looking, keeps what they entered, and can't run twice from a double tap.

## Review Focus

- Signing in to another account, or changing servers, with photos not uploaded: the app says how many would be lost and loses none without a yes. Killed between the two databases' changes, it never shows or uploads one account's photos in another.
- A server with Fitness or photos off, or that turns them off later: photos stay on the phone and usable, with one calm line and no error badge or endless retries. Turned on again, they upload.
- Rows this app didn't write: two values of one metric on a day (from an assistant or two offline phones), an unknown metric, a photo with pose `other`, unreadable JSON in `body_metrics_visible`, a target of 0 kcal, days before the first weigh-in. Shown or skipped, never a crash or a silent delete.
- Moving photos twice, after deleting one here, with a file missing or unreadable, or stopping halfway: nothing doubled, nothing brought back, and the list says which ones weren't copied.
- Three years of data: Insights on All opens without a visible stall, and 300 photos scroll without loading full-size images.

## Order

| Phase | Tasks at the same time                                               | Needs   |
| ----- | -------------------------------------------------------------------- | ------- |
| A     | 1 Rules · 2 Photo package · 3 Photo-only sync                        | nothing |
| B     | 4 Data, provider and routes                                          | A       |
| C     | 5 Measurements · 6 Photos and Compare · 7 Insights · 8 Moving photos | B       |
| D     | 9 Verify                                                             | C       |

Each task has its own worktree, branch and Compose project name (`-p mt-<task>`), and changes only the files it lists. Task 4 puts every route and stub in place, so in phase C each builder replaces stubs and adds tests in its own folder. Before a commit: `pnpm lint`, `pnpm format:check`, and the touched packages' `typecheck` and `test:unit`, independent ones at the same time.

---

## Phase A

### Task 1: Measurement and Insights rules

**Files:** Create `packages/shared/src/body/{metrics,index}.ts`, `packages/shared/src/insights/index.ts`, `packages/shared/test/{body,insights,body-golden}.test.ts`, `scripts/{gen-body-fixtures.sh,body_fixtures_test.dart}`, `fixtures/body/body_vectors.json`. Modify `packages/shared/src/index.ts` (`export * as body`, `export * as insights`).

**Produces:**

```ts
// body
type MetricKind = 'circumference' | 'percent' | 'mass' | 'ratio';
type MetricGroup = 'upper' | 'arms' | 'legs' | 'composition' | 'ratios';
interface Metric {
  key: string;
  label: string;
  kind: MetricKind;
  group: MetricGroup;
  tip: string | null;
}
const METRICS: readonly Metric[]; // 18, in the old app's order, keys unchanged, labels in title case
const GROUPS: readonly { key: MetricGroup; label: string }[];
const METRIC_RANGE: Record<MetricKind, { min: number; max: number }>; // 5–250 cm, 2–70 %, 15–200 kg, 0.1–3
const MAX_PINNED = 3;
interface MetricPoint {
  date: string;
  value: number;
  id: string | null;
}
function metricByKey(key: string): Metric | null;
function readVisible(raw: string | null): string[]; // METRICS order; default waist, body_fat
function readPinned(raw: string | null, visible: readonly string[]): string[]; // stored order, visible only; default body_fat, waist
function allSeries(rows: readonly BodyMetricRow[], heightCm: number | null): Record<string, MetricPoint[]>; // oldest first
function pointOnOrBefore(series: readonly MetricPoint[], date: string): MetricPoint | null;

// insights
type Range = 'days30' | 'days90' | 'year' | 'all'; // the values stored in insights_range
type Adherence = 'onTarget' | 'near' | 'off';
function readRange(raw: string | null): Range; // days30 unless known
function adherenceOf(intakeKcal: number, targetKcal: number): Adherence;
function build(a: {
  range: Range;
  today: string;
  days: readonly ReplayDay[];
  intake: Readonly<Record<string, Macros>>;
  targets: readonly TargetRow[];
}): InsightsData;
```

`InsightsData` has the Dart class's fields: `range`, `days` (`date, engine, intake, target, adherence`), `weeks` (`start, daysInRange, loggedDays, avgIntakeKcal, avgTargetKcal, avgExpenditureKcal, trendChangeKg`), `avgIntake`, `avgTarget`, `avgExpenditureKcal`, `trendChangeKg`, `isEmpty`.

- Two rows of one metric on a day: the newest `created_at` counts, then the larger `id`; the others are kept. The Dart code lists both; the difference is named in the test.
- An unreadable or non-list setting is the default; unknown keys in it are ignored and kept when it's written.
- `build` finds a day's target without going through every row for every day.

- [ ] **Fixtures from the old app's own code**, as `scripts/gen-plan-fixtures.sh` does: `InsightsBuilder.build` for all four ranges on an empty account, one day, 20 days, 3 years, gaps, targets with null weekday and tied dates, a target of 0; `metricSeries` for every key; `pointOnOrBefore`; the ranges and defaults.
- [ ] **Failing tests:** every fixture; adherence at exactly 10% and 25%; a year over a daylight-saving change has 365 days; today's intake is left out; the row rules above.
- [ ] Implement. Commit `feat(shared): measurement and Insights rules, checked against the app`.

### Task 2: `packages/mobile-photos`

**Files:** Create `packages/mobile-photos/**` (as `mobile-core` is set up: source exports, no build). Move into it, with `git mv`, `apps/mobile/src/photos/{cache,device,files,files.device,photos,pipeline,prune,transport,uploads}.ts` and `ui/{compare-slider,photo-grid,photo-image}.tsx`. Split `provider.tsx`, `ui/{compare-screen,photo-edit,photo-view,photos-screen}.tsx` into the shared part there and a thin one in Fitness. Fitness's tests move no further than their imports.

**Produces:**

```ts
type PhotoRow = FitnessRow<'fit_progress_photos'>;
type PhotoWrite = LocalWrite<'fit_progress_photos'>;
/** What an app gives the provider. */
interface PhotoSource {
  db: SyncDb | null;                       // holds the upload queue
  rows: () => readonly PhotoRow[] | null;  // now; null until read
  list: readonly PhotoRow[] | null;        // the same, for rendering
  write: (writes: PhotoWrite[]) => Promise<void>;
  exists: (id: string) => Promise<boolean>;
  owner: () => Promise<string | null>;
  syncTick: unknown;                       // changes when a sync ended
  enabled: boolean;
}
PhotosProvider({ source, session, files?, sha256?, resize? })
usePhotos(); useUploads(); usePhotoImage(row, { verify? });
photoUploadsHeld(kvTable): HeldWork;
// Shared screens' bodies: rows, `today` and navigation come in as props.
PhotosGrid, PhotoViewer, PhotoEditor, Compare
```

`Compare` takes `caption?: (row) => string | null` (Fitness: body fat), `presets?: readonly { label: string; from: string }[]` (a date) and `onShare?: (uri) => void`; Fitness passes only `caption`, so its screen stays as it is. The upload queue's table and key (`device_kv`, `photos.uploads`) stay the same in Fitness.

- [ ] Fitness's photo tests pass before and after with only import paths changed; run its whole suite, typecheck, `expo export` for iOS and `expo-doctor`.
- [ ] **Failing tests** in `packages/mobile-photos` (run by Fitness's jest, as `mobile-core`'s are): the provider on a bare fake source, without anything of a workout; a preset picks the photo of the same pose nearest to its date as "before", and never the "after" one; `onShare` gets one image with both dates.
- [ ] Commit `refactor(mobile): progress photos in packages/mobile-photos`.

### Task 3: Syncing only the photo rows

**Files:** Modify `packages/shared/src/api/sync.ts`, `apps/api/src/{services,routes}/sync.ts`, `openapi.json`, the generated client, `packages/mobile-core/src/sync/{engine,provider,transport,types,domain}.ts(x)`. Create `packages/shared/src/sync/photo-rows.ts`. Tests: `apps/api/test/int/sync-tables.test.ts`, `apps/mobile/__tests__/mobile-core/part-domain.test.ts`.

**Server:** `GET /{domain}/v1/sync/pull` takes `tables`, a comma-separated list of the domain's table names; an unknown one is 400. Only those tables are read. `next` keeps its meaning: the account's `rev` when caught up. Without it, nothing changes.

**Phone:**

```ts
/** Fitness's domain with only its photo rows: same name and address, `tables: ['fit_progress_photos']`. */
const PHOTO_SYNC: SyncDomainDef<'fit_progress_photos'>;
interface LocalDomain<T> { …; /** Only some of the domain's tables: asks for these, and drops others a server sends anyway. */ part?: boolean }
createSync({ …, optional?: boolean })   // a 404 for the domain is `phase: 'idle'`, `served: false`, no error and no retries until the next start or Sync Now
useSyncStatus().served: boolean         // true until told otherwise
```

- [ ] **Failing tests, server:** only the named table's rows across pages, with revs taken by other tables between them; tombstones too; another account's never; 400 for a macro table on the Fitness domain; the plain pull's answers unchanged.
- [ ] **Failing tests, phone:** against a fake server that ignores `tables`, a page of nothing but workout rows still moves the cursor and stores none; edits, deletes and tombstones converge with a full Fitness client on the same account, over the seeds `sync-convergence` uses; 404 gives `served: false`, keeps pending changes, and uploads them once served; a 404 without `optional` is still an error.
- [ ] `make gen-openapi`. Commit `feat(sync): a client can sync some of a domain's tables`.

---

## Phase B

### Task 4: Data, photo provider and routes

**Files:** Create `apps/mobile-macro/src/photos/{db/**,sync.ts,provider.tsx}`, `src/data/{body,body-hooks,insights}.ts`, the stub screens and route files below, tests in `__tests__/{data,photos}`. Modify `src/data/{actions,hooks,types}.ts`, `src/sync/provider.tsx`, `src/prefs/prefs.ts`, `app/_layout.tsx`, `app/(tabs)/(body)/_layout.tsx`, `app/(tabs)/(dashboard)/_layout.tsx`, `app/(settings)/_layout.tsx`, `src/settings` (account and server screens only), `app.json`, `package.json`.

**Produces:**

```ts
useMetrics(): { visible: string[]; pinned: string[]; series: Record<string, body.MetricPoint[]> } | null
useInsights(): insights.InsightsData | null;  useInsightsRange(): insights.Range
// added to useActions()
saveMeasurements(date: string, values: Record<string, number | null>): Promise<void>   // null removes that day's
deleteMeasurement(id: string): Promise<BodyMetricRow | null>;  restoreMeasurement(row): Promise<void>
setMetricVisible(key, on): Promise<void>;  setMetricPinned(key, on): Promise<boolean>   // false: three already
setInsightsRange(range): Promise<void>
usePhotoRows(): readonly PhotoRow[] | null;  usePhotoPoses(): PhotoPose[]
usePhotoSync(): { served: boolean; waiting: number; failed: number }
```

Routes: `(tabs)/(body)/{measurements,metric/[key],photos/index,photos/[id],compare}`, `(tabs)/(dashboard)/insights`, `(settings)/{measurements-shown,photo-poses}`; modals `measure`, `photo`.

- **Two databases.** `photos.db` has `mobile-core`'s sync tables, `fit_progress_photos` and `device_kv`. The diary's sync gets `held` work: the photo store's pending rows and queued uploads, so claiming, Reset and Change Server count them. Clearing it also clears the photo store.
- The databases can't change in one transaction. So at start, before the photo sync or any photo is shown, if `photos.db` belongs to another account or server than the diary's data, it's cleared: the diary's change happened only with nothing held, or after a yes.
- Saving measurements for a date writes into that day's counted row per metric and deletes the day's others of that metric, in one `data.write`.
- Sync Now runs both. The account screen's "changes waiting" includes photos.
- Hiding a metric unpins it. `body_photo_views` isn't in the synced settings, so poses are a phone setting (`photo_poses`, default all).
- iOS texts: camera "Take progress photos." and library "Choose progress photos.". Camera already has a use here: the text covers both barcode and photos.

- [ ] **Failing tests:** each Review Focus line about accounts, with the app killed between the two clears; Reset with two photos waiting says so and keeps them on Cancel; `served: false` leaves adding, viewing and deleting working; a value out of `METRIC_RANGE` or a date after today is refused; double saves write once; the measurement rows this app writes are the old app's shape (`wire-rows` schema, `source` `manual`), and the two-app seeds still converge.
- [ ] Implement. Commit `feat(macro): measurements, photos and Insights in the data layer`.

---

## Phase C

### Task 5: Measurements

**Files:** `apps/mobile-macro/src/measurements/**`, the Body screen (`src/body/body-screen.tsx`), `measurements-shown` screen; tests in `__tests__/measurements`.

- **Body**, under the weight trend: Measurements (pinned first, then the other visible ones, each with its latest value, date and change since the one before; Log Measurements; All Measurements), then Photos (the three latest, Add Photo, All Photos, Compare; Task 6 exports `LatestPhotos`), then the weigh-ins. + becomes a menu: Log Weight, Log Measurements, Add Photo.
- **Log Measurements:** the date, then a field per visible metric in its group with the unit and tip, showing that day's values; empty means not measured. Out of range says the range in the person's units.
- **A metric:** the chart with 30 Days, 90 Days, Year, All; its entries, swipe to delete with Undo; Pin or Unpin; the tip. Ratios have no entries to delete and say what they're made from; Waist-to-Height without a height links to Profile.
- **Measurements Shown** (Settings, and from All Measurements): a switch per metric, by group.
- [ ] **Failing tests** for each line, plus pounds and inches, a decimal comma, an unchanged field keeping its exact stored value, the fourth pin saying why not, large text. Commit `feat(macro): body measurements`.

### Task 6: Photos and Compare

**Files:** `apps/mobile-macro/src/photos/ui/**`, `photo-poses` screen; tests in `__tests__/photos/ui`. Also `packages/mobile-photos` (nobody else changes it in this phase), for optional props that Fitness doesn't pass: the poses offered, the grid's status line, content under Compare for the pair shown and without photos, Choose Dates, and extra lines in the shared picture. Fitness's tests pass unedited.

- The grid, viewer, editor, Side by Side and Slider from `mobile-photos`, as in Fitness. Captions: weight trend and waist on or before the photo's day, when known.
- **Compare presets**, as in the old app's `compare_screen.dart`: Last Week (7 days), Last Month (30), Last 3 Months (91), Since Goal Start (with an active goal) and Choose Dates, in a menu beside the pose. Under the photos, Changes lists weight trend and each visible metric on or before both dates with the difference. With no photos, Compare still shows Changes.
- **Sharing** makes one picture of both photos with their dates. Weight and waist change are added only if switched on in its options (off at first).
- Not served: "Photos stay on this iPhone. Your server doesn't store them." once, at the grid's top. Waiting and failed uploads as Fitness shows them.
- Denied camera or library access says so and opens Settings.
- [ ] **Failing tests** for each line; 300 rows render only what's near the screen. Commit `feat(macro): progress photos and Compare`.

### Task 7: Insights

**Files:** `apps/mobile-macro/src/insights/**`, a row in `src/dashboard/trends.tsx`; kit chart parts in `packages/native-ui/src` if `TimeChart` can't draw two lines; tests in `__tests__/insights`.

- The range as a segmented control, kept in the account. Then Energy (expenditure line, eaten bars, target line), On Target (the days within 10%, within 25% and further off, in words and marks as well as color), Weight (trend and weigh-ins), Average Macros (eaten beside target), Weeks (newest first: logged days, eaten, target, expenditure, trend change).
- Touching a chart shows that day's values; beyond 120 days the bars are weekly averages.
- Before the first sync, without a profile, and with nothing logged: what's missing and where to add it.
- [ ] **Failing tests** for each line, kilojoules and pounds, the screen reader's text, and building All over three years (under 100 ms in the test). Commit `feat(macro): Insights`.

### Task 8: Moving the old app's photos

**Files:** `apps/mobile-macro/src/move/{photos.ts,old-files.ts,old-app.ts,move-screen.tsx,words.ts}`, `src/prefs/prefs.ts`; tests in `__tests__/move`.

- `progress_photos` rows (id, local_date, view, file_name) and files from `progress_photos/` in the picked folder. For each: read, `stripPhotoMetadata`, hash, store, a row **with the old id**, queue. `view` is `pose`.
- The step shows how many there are and how much room they take, and copies one at a time with progress. Ids copied are kept (`moved_photos`), so one deleted here stays deleted. The folder may only be readable while it's open: everything is read before leaving the step.
- Missing or unreadable files are listed by date and pose. The end says that photos are on this iPhone, and how many are still to upload.
- An old `body_photo_views` sets this phone's poses if nobody changed them here.
- [ ] **Failing tests** on the old schema's own SQL with generated images: each line, EXIF with a location gone from the bytes stored, the source folder byte for byte the same after, stopping at the second of three and going on, no room left. Commit `feat(macro): photos move from the old app`.

---

## Phase D

### Task 9: Verify

- [ ] Maestro: `log-measurements`, `photo-add` (a generated image put in the simulator's library), `compare`, `insights`, beside the 11 flows there; Fitness's `photo-add` and `measures-entry` again.
- [ ] One account on the simulator, with this app and Fitness: a photo added in each shows in the other, a delete too. Once against an API image built from `main`, which doesn't know `tables`, and once against this branch's.
- [ ] Moving photos from a folder with the old app's layout on the simulator.
- [ ] Screenshots of every new screen in light, dark, the largest text and more contrast, each looked at.
- [ ] Docs: README, `CLAUDE.md` (`mobile-photos`, the two databases, `packages/shared/src/{body,insights}` follow the app), `docs/mobile-install.md`.
- [ ] The whole suite, one review against Review Focus on Opus, one fix pass, PR to `integration`, all checks finished before the squash merge. Then SideStore, build 60 or later, for both apps if Fitness's build changed.

## Decisions

1. **The phone drops rows it didn't ask for**, so photos work with the live server today; `tables` only saves the download. Cost: until the server is updated, the first photo sync also downloads the workout history and throws it away.
2. **A second database for photo rows**, since `mobile-core`'s sync tables serve one domain per database. Cost: the two can disagree if the app is killed, which the check at start settles.
3. **Fitness's measurements stay separate**, as the spec says, though both apps have a waist. Cost: typed twice by someone who uses both.
4. **Photos aren't on the Dashboard, and pinned measurements are on Body**, as the spec says. The old app pins to its Dashboard. Cost: one section to add.
5. **Changes shown when sharing are off at first**, since the picture leaves the phone. Cost: one tap.
6. **Poses shown are a phone setting**, as syncing it needs a server change. Cost: set once per phone.
