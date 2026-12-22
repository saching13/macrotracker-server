# Native iOS design 4/4: Exercises, Progress, body and sign in — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:test-driven-development. Tasks 2–5 run at the same time in separate worktrees: change only the files your task lists.

**Goal:** Every screen left uses the shared kit, and the old components, fonts and icons are gone.

**Architecture:** The kit gains charts, a menu row and the system search field (Task 1, done first with every new route in place as a stub). Then four tasks fill in screens in parallel, and the last removes what's unused. Pure modules (`stats/{compute,view}`, `measures/measures`, `photos/photos`, `workout/library`) keep their functions; new behavior adds functions beside them.

**Tech Stack:** as in parts 2 and 3.

**Spec:** `docs/superpowers/specs/2026-12-21-ios-native-ui-design.md`

## Global Constraints

- Docker only for tools; no new dependencies; no `Platform.OS` in screens; system blue the only accent (chart data and the body graph's recovery colors stay data colors); title case for buttons, menu items and section headers; 44-point targets; American English.
- At large text (`useLargeText()`), things side by side go under each other; nothing is cut off.
- Works offline; no change to data formats, sync, the API or `packages/shared`.
- Writes go through `live.save`. A failed write says why where the person is looking, and keeps what they typed.
- Editors are root modals with Cancel and Save, `useUnsavedChanges`, `ScreenEdits` / `useEditorFields`.
- Toolbar buttons use `HeaderActions`; destructive actions use `confirm` with the action named.
- `/exercises`, `/exercises/ID`, `/progress`, `/statistics`, `/report?period=&date=`, `/measures`, `/measures/edit?date=`, `/photos/ID`, `/photos/compare?before=&after=` keep opening the same content.

## Review Focus

1. A custom exercise archived or edited while it's in a routine, a live workout or a past one: everything keeps its name and history.
2. The catalog isn't downloaded yet (first launch offline): search, New Exercise and the pickers still work and say why the list is short.
3. No data at all, or one workout, on Progress, Muscles, Statistics and Reports: no NaN, no empty charts without a word.
4. A photo or a measurement day deleted on another phone while its screen, editor or Compare is open.
5. The picker opened from a sheet over the live workout returns to that sheet, and closing it changes nothing.

---

### Task 1: Kit parts and routes

- [x] `BarChart`, `LineChart`, `HBar`, `MenuRow`, `SearchField` in `packages/native-ui`; routes `/muscles`, `/photos`, `/measures/entries`, `/pick-exercise`, `/exercises/ID/edit` (`new` makes one), and `/measures/edit`, `/photos/add` as root modals.

### Task 2: Exercises

**Files:** `src/exercises/**` (new), `src/stats/ui/{library-screen,exercise-screen}.tsx` (move to `src/exercises/ui/`), `src/media/ui/exercise-media.tsx`, `src/workout/library.ts`, `src/workout/ui/exercise-picker.tsx` (delete), the `ExercisePicker` call sites (`live-screen`, `workout-edit`, `routine-editor`, `gym-edit`), `app/(tabs)/(exercises)/**`, `app/exercises/**`, `app/pick-exercise.tsx`, `app/(tabs)/(workout,history,exercises,progress)/exercises/[id].tsx`; tests `__tests__/exercises/**`, `__tests__/media/**`, the exercise parts of `__tests__/stats/screens.test.tsx` and of the call sites' tests.

- **Library:** `SearchField`; a Filter toolbar menu with Muscle ▸, Equipment ▸, Type ▸ (checked choices), Archived, and Clear Filters when any is on; the icon shows that a filter is on. Your own exercises first in their own section (My Exercises), then All Exercises. Rows: thumbnail, name, "Chest · Barbell", and how many sessions. Virtualized (`GroupedList`). Archived lists only archived ones, each with Restore. The + button opens `/exercises/new/edit`.
- **Form:** Name, How It's Logged, Equipment, Main Muscle, as in the picker's form. When editing, How It's Logged can't change once a set of the exercise exists, and says why (past sets would lose their numbers). Name is required, 200 characters at most.
- **Exercise screen:** media, details, personal records, strength level, charts, set records, history with links to workouts: everything there today. A custom exercise gets Edit and Archive (confirmed) in "…"; an archived one shows Restore. Catalog exercises have neither.
- **Picking:** `src/exercises/pick.ts`: `usePickExercise(): (request: { title: string; suggestions?: readonly string[]; exclude?: ReadonlySet<string>; onPick: (id: string) => void }) => void` keeps the request outside React and pushes `/pick-exercise`. The screen shows Cancel, search, filters, Suggested (backups) first, New Exercise (makes it and picks it), and picks once. With no request (a link, a relaunch) it closes. It works over the live workout and over the editors' sheets.
- [ ] Commits: `feat(mobile): the exercise library in the system's design, with your own exercises`, `feat(mobile): pick an exercise from the same list`.

### Task 3: Progress, Muscles, Statistics, Reports

**Files:** `src/stats/{compute,view}.ts`, `src/stats/ui/{progress,muscles,statistics,report}-screen.tsx`, `src/stats/ui/{parts,body-map}.tsx`, the routes `progress`, `muscles`, `statistics`, `report`; tests `__tests__/stats/**` except the library and exercise screens. Leave `LinkRow`, `Divider` and `Figure` exported from `parts.tsx` for the other tasks; Task 6 removes them.

- **Progress:** the weekly chart (`Segmented` Duration, Volume, Reps) under its figure; Last 7 Days with each day trained and the streak; then rows: Muscles, Statistics, Measurements, Photos (by module), Reports. Total workouts and lifetime volume stay as rows. The Exercises row goes (it's a tab).
- **Muscles:** `Segmented` Volume, Frequency, Recovery; the body graph front and back with today's art; a list of every muscle with its value. A range menu (Last 7 Days, Last 30 Days, Last 3 Months, Last Year, All Time) drives both, hidden for Recovery. Past 7 days, Frequency is the average number of days a week. Volume shades scale to the range's busiest muscle.
- **Statistics:** `Segmented` 30 Days, 3 Months, Year, All; sets per muscle (top six, Show All); share of sets against the period before; main exercises. No body graph.
- **Reports:** `Segmented` Month, Year in one screen; arrows to step; totals against the period before; workout days on the calendar's `MonthGrid` (Year: workouts per month as bars, with the busiest named); records; muscles; top exercises. A day or a record opens its workout.
- [ ] Commits: `feat(mobile): Progress and Muscles`, `feat(mobile): statistics and reports in the system's design`.

### Task 4: Measurements

**Files:** `src/measures/**`, the routes under `measures`; tests `__tests__/measures/**`.

- **Screen:** one card: the measurement (a menu), its latest value and date, the range (`Segmented`), the line chart with the goal band for weight; below, every measurement with its latest value, and tapping one shows it above and scrolls up. + opens the form; All Entries opens `/measures/entries`.
- **Entries:** by date, newest first, each with its summary; tapping opens `/measures/edit?date=`; swipe to delete, confirmed.
- **Form:** Date, then every measurement as a `FieldRow` in the person's units; empty ones aren't saved; Delete Entry for an existing date; bad numbers and a bad date say so.
- [ ] Commit: `feat(mobile): measurements in the system's design`.

### Task 5: Photos and Compare

**Files:** `src/photos/ui/**`, `src/photos/photos.ts`, the routes under `photos`; tests `__tests__/photos/**`.

- **Grid:** by day, the pose on each photo; filter All, Front, Side, Back; upload problems above it with Try Again; + is a menu, Take Photo and Choose Photo; Compare beside it, disabled with fewer than two photos of any one pose.
- **Photo:** full width, date and pose; Edit, Compare, Delete (confirmed).
- **Form:** date, pose, notes, as today, with Cancel and Save.
- **Compare:** `Segmented` Side by Side (default) and Slider. Oldest and newest of a pose; a pose menu. Side by Side shows each photo's date and the body fat measured that day; tap a side, then a thumbnail to change it. Slider is today's.
- Photo files, uploads and privacy rules don't change.
- [ ] Commit: `feat(mobile): photos and side by side compare`.

### Task 6: Sign in, cleanup, verification

- [ ] Sign in as a grouped form with one prominent button and autofill as now.
- [ ] Remove `src/{ui,theme,stack-page,fonts}`, `src/workout/ui/sheet.tsx`, `src/stats/ui/charts.tsx`, Figtree, Ionicons and `expo-blur` with their license entries; `make lint typecheck test-unit`.
- [ ] Maestro: update `measures-entry`, `photo-add`, `sign-in`; add `custom-exercise`. Screenshots of every screen in light, dark with more contrast, and the largest text.
- [ ] Update `CLAUDE.md`, `docs/fitness-mobile-plan.md`, `docs/mobile-install.md`.
- [ ] One Opus review, one fix pass, PR to `integration`, CI, squash merge.
