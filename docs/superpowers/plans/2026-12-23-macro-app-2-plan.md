# MacroTracker App, Part 2: Plan — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `apps/mobile-macro` sets up a new account and runs its goal, program, weekly check-in and weigh-ins, with the current app's numbers, and has the full Dashboard.

**Architecture:** The rules that turn a profile, goals, programs, weigh-ins and the diary into targets go in `packages/shared/src/plan`: pure, over synced rows, on top of the unchanged engine. The app's data layer reads those rows live, replays the engine in memory, and writes each change (goal, program and targets together) in one transaction. Screens use `packages/native-ui`; setup, goal and program share one flow component that asks one question a screen.

**Tech Stack:** as part 1; no new dependency. Sliders and wheels come from `@expo/ui`, charts from `react-native-svg`.

**Spec:** `docs/superpowers/specs/2026-12-22-macrotracker-app-design.md`. Mockups: canvas "MacroTracker phone app". Behavior: the Flutter app, `github.com/saching13/MacroTracker` main at `b0977e5`, in `lib/features/{coach,onboarding,weight,dashboard}` and `lib/core/db/engine_orchestrator.dart`. The checkout in `~/Projects/MacroTracker` is older (`dddf5f9`: no server sync, random target ids) and has the owner's uncommitted changes: never build from it or change it. Use a fresh clone elsewhere.

## For the owner

The spec wants old and new results shown to the owner before a fix changes targets. There are three, for 80 kg, 2,600 kcal expenditure and losing 0.5 kg a week, so 2,050 kcal a day either way:

| Case                                                                                  | Current app: protein / carbs / fat | Fixed: protein / carbs / fat  |
| ------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------- |
| 1. New collaborative program, days not adjusted, diet Low-Fat                         | 144 / 184 / 82 g (diet ignored)    | 144 / 240 / 57 g              |
| &nbsp;&nbsp;&nbsp;the same, diet Low-Carb                                             | 144 / 184 / 82 g                   | 144 / 111 / 115 g             |
| &nbsp;&nbsp;&nbsp;the same, diet Keto                                                 | 144 / 184 / 82 g                   | 144 / 30 / 150 g              |
| 2. Coached, Low-Carb, High protein, Lifting; then height corrected in the profile     | 144 / 184 / 82 g (program reset)   | 192 / 96 / 100 g (unchanged)  |
| 3. Coached with a custom 30/40/30 split; then Training set to Lifting in Edit Program | 160 / 176 / 78 g (split dropped)   | 154 / 205 / 68 g (split kept) |

**Question: should 1 be fixed?** Until the answer is yes it gives the current app's result: Task 1 puts it behind one constant, `DIET_SETS_COLLABORATIVE_CARBS`, which stays `false`. Nothing waits for the answer. Saved programs keep their targets either way, until someone changes the diet in them.

Cases 2 and 3 are built fixed: they only stop a program changing without being asked. Show the table before Tasks 10 and 11 merge.

## Global Constraints

- Part 1's constraints hold: Docker only for tools; `SYNC_SCHEMA` for macro stays 11 and no column is added; macro rows travel and are stored as the Flutter app does (0/1, JSON text); system controls, colors, type and symbols; title case on buttons, menus and section headers; `native-ui` has no routes, data access or app-specific names; squash merge to `integration`, never `main`.
- `packages/shared/src/engine` and its fixtures don't change. A result that differs from the app's is a bug in the new code.
- No server change. Everything goes through sync.
- **Nothing is calculated before the first full sync is done** (`sync_state.last_synced_at` is set): no estimate, no check-in, no setup, no goal or program change, no targets. Logging a weigh-in is allowed, since it replaces nothing.
- Every plan write is one `data.write([...])` that holds the goal, the program and the seven targets rows, with no `await` between reading and writing.
- Targets rows: one per weekday (1–7), `effective_date` today, id `targetsId(date, weekday)`, one `generated_at` and `expenditure_estimate` for all seven, `reason` one of `initial`, `check_in`, `goal_change`, `program_change`.
- "Today" is the local date at the moment of saving (`localDate(data.now())`); `useToday()` is only for showing.
- Weights are stored in kg and energy in kcal. Conversions go through `units`, weights are shown and typed through `useWeightUnit()` (Task 4) and energy through `useEnergy()`. A field nobody changed keeps its stored value.
- Every write that can fail says why where the person is looking, keeps what they entered, and can't run twice from a double tap.
- 44-point targets. At large text (`useLargeText()`), things side by side go under each other. A chart is one element for screen readers, with its values in words. Color is never the only signal.
- American English, plain words. No other app is named or imitated: wording, layout and art are ours. Text quoted here is final; the Flutter app's text is a reference for meaning only.

## Review Focus

- A phone that just signed in and has only half the account: it never opens setup, never writes targets, and says that it's still syncing. The same after Reset, and after changing to another account.
- Both apps used offline for a week, then synced: two active goals, two active programs, two check-ins on one day, one phone reopening a goal the other deleted. One goal and one program end up active on both, and no screen fails.
- The clock passes midnight, or the time zone changes, with Check-In, a flow or Log Weight open: the date saved is the day at the tap.
- Closing or killing the app halfway through a flow: nothing is written. Failing on the last step: nothing is written, and the choices are still there.
- Rows this app didn't write: `rate_unit` `pct_per_week`, null `macro_style` or `target_weight_kg`, `status` `completed`, `calorie_floor` `none`, unreadable `day_plan` or `partial_days`, targets with a null `weekday`. They're shown and kept, never "corrected" by opening a screen.
- Pounds and kilojoules everywhere, screen-reader text too; a decimal comma in every number field.
- Three years of history on a phone: opening the Dashboard and logging a food stay immediate (the replay is cached until a weigh-in, the diary, the profile or the marked days change).

## Order

| Phase | Tasks at the same time                                                                       | Needs   |
| ----- | -------------------------------------------------------------------------------------------- | ------- |
| A     | 1 Plan rules · 2 Kit parts                                                                   | nothing |
| B     | 3 Data layer · 4 App parts and routes                                                        | A       |
| C     | 5 Dashboard · 6 Body · 7 Strategy · 8 Check-In · 9 Goal · 10 Program · 11 Setup and Settings | B       |
| D     | 12 Verify                                                                                    | C       |

Each task has its own worktree and branch, and changes only the files it lists. Task 4 puts every route, header and stub screen in place, so in phase C each builder replaces stub files and adds tests in their own folder: no two tasks share a file. A builder who needs something from another task's file asks for it rather than editing it. `README.md`, `CLAUDE.md` and docs are Task 12's.

**Check command**, unless a task says otherwise, with `run` short for `docker compose -p mt-test --env-file .env.test run --rm node`:

```sh
run sh -c 'cd apps/mobile-macro && pnpm exec jest <the task’s test folder>'   # while working
run sh -c 'pnpm lint && pnpm format:check && pnpm --filter @macrotracker/mobile-macro typecheck && pnpm --filter @macrotracker/mobile-macro test:unit'   # before the commit
```

Two worktrees must not share the `mt-test` project at the same moment: give each its own `-p` name.

---

## Phase A

### Task 1: Plan rules in `packages/shared`

**Files:** Create `packages/shared/src/plan/{index,ids,rows,goals,program,setup}.ts`, `packages/shared/test/{plan,plan-golden}.test.ts`, `fixtures/plan/{plan_vectors.json,SOURCE}`. Modify `packages/shared/src/index.ts` (one line: `export * as plan from './plan/index.js'`).

**Consumes:** `engine` (`replayHistory`, `computeWeekPlan`, `programFromCodes`, `checkInSchedule`, `encodeDayPlans`, `decodeDayPlans`, `maintenanceRange`, `maintenanceDirection`, `lowFloorKcal`, …), `SyncRow`, `addDays`.

**Produces** (everything pure: ids and times are passed in):

```ts
type ProfileRow = SyncRow<'user_profile'>; // and GoalRow, ProgramRow, TargetRow, WeightRow
type GoalType = 'lose' | 'maintain' | 'gain';

// ids.ts — SHA-1 written out: React Native has no synchronous one, and a write can't wait
function targetsId(effectiveDate: string, weekday: number): string; // uuid v5, URL namespace, `macrotracker:targets:${date}:${weekday}`

// rows.ts
interface PlanRows {
  profile: ProfileRow | null;
  goals: readonly GoalRow[];
  programs: readonly ProgramRow[];
  /** The newest row by effective_date, then generated_at. */
  latestTargets: TargetRow | null;
  /** The day's average weigh-in, by date. */
  weights: Readonly<Record<string, number>>;
  /** Logged kcal by date; a day with nothing logged isn't in it. */
  intakes: Readonly<Record<string, number>>;
  partialDays: ReadonlySet<string>;
  /** 0 is Monday. */
  checkInDow: number;
}
interface At {
  today: string;
  now: string;
} // local date; ISO time
type Reason = 'initial' | 'check_in' | 'goal_change' | 'program_change';
function activeGoal(goals: readonly GoalRow[]): GoalRow | null; // several: the newest created_at, then id
function activeProgram(programs: readonly ProgramRow[]): ProgramRow | null; // several: the newest started_at, then id
function parsePartialDays(value: string | null | undefined): Set<string>; // unreadable: empty
function partialDaysText(days: ReadonlySet<string>): string; // sorted JSON
function parseCheckInDow(value: string | null | undefined): number; // anything but 0–6: 0
function replayRows(rows: PlanRows, today: string): engine.EngineReplay | null; // null without a profile or a weigh-in
function engineProgram(rows: PlanRows, program: ProgramRow): engine.Program; // sex, the goal's target weight; unreadable day_plan: null
function weekFor(rows: PlanRows, replay: engine.EngineReplay): engine.WeekPlan | null; // null without a program
function issueTargets(rows: PlanRows, at: At, reason: Reason): TargetRow[]; // seven rows, or none when there's nothing to go on
function checkInStatus(rows: PlanRows, today: string): engine.CheckInStatus | null; // null before the first targets
interface CheckInPreview {
  week: engine.WeekPlan;
  expenditureKcal: number;
  previousExpenditureKcal: number | null;
  dataDriven: boolean;
  trendKg: number;
  trendChangeKg: number | null;
  averageIntakeKcal: number | null;
  loggedDays: number;
  weighIns: number;
}
function checkInPreview(rows: PlanRows, today: string): CheckInPreview | null;

// goals.ts
/** Rows to upsert, whole. */
interface PlanChange {
  goals: GoalRow[];
  programs: ProgramRow[];
  targets: TargetRow[];
}
interface GoalChoice {
  type: GoalType;
  targetKg: number | null;
  rateKg: number;
}
const PACE: Record<'lose' | 'gain', { min: number; max: number; limit: number }>; // .0025 .01 .015 · .001 .005 .01
const PACE_STEP = 0.0005; // also the least
const DEFAULT_PACE = 0.005;
const TARGET_KG = { min: 30, max: 250 };
function weeklyKg(row: Pick<GoalRow, 'rate_value' | 'rate_unit'>, trendKg: number): number; // pct_per_week too
function defaultTargetKg(type: GoalType, trendKg: number): number; // × .93, × 1.05, × 1
function targetProblem(
  type: GoalType,
  targetKg: number,
  trendKg: number,
): 'wrong-way' | 'out-of-range' | null;
function paceVerdict(type: 'lose' | 'gain', pace: number): 'slow' | 'recommended' | 'fast';
function goalForecast(
  c: GoalChoice,
  a: { trendKg: number; expenditureKcal: number; today: string },
): { weeks: number | null; finish: string | null; dailyKcal: number }; // maintain: no finish
function goalProgress(
  goal: GoalRow,
  trendKg: number,
  today: string,
): { share: number; leftKg: number; reached: boolean; finish: string | null } | null; // null without start, target or a direction
function startGoal(
  rows: PlanRows,
  choice: GoalChoice,
  ids: { goal: string; program: string },
  at: At,
): PlanChange;
function editGoal(
  rows: PlanRows,
  change: { targetKg?: number | null; rateKg?: number },
  ids: { program: string },
  at: At,
): PlanChange;
function reopenGoal(rows: PlanRows, goalId: string, ids: { program: string }, at: At): PlanChange;

// program.ts
interface ProgramChoices {
  style: engine.ProgramStyle;
  diet: engine.MacroStyle;
  protein: engine.ProteinLevel;
  floor: engine.CalorieFloor;
  training: engine.Training;
  /** Coached: weekdays (0 is Monday) that get more; null spreads evenly. */
  extraDays: readonly number[] | null;
  /** Collaborative and manual: seven days; null when none was changed. */
  days: readonly engine.DayPlan[] | null;
}
type ProgramStep = 'style' | 'diet' | 'floor' | 'training' | 'extra-days' | 'protein' | 'days';
const EXTRA_DAY_SHARE = 1.2;
const DAY_SHARE = { min: 0.6, max: 1.5, step: 0.05 };
const CARB_SHARE = { min: 0.05, max: 0.95, step: 0.05 };
const FIXED_MAX = { kcal: 10_000, grams: 1_000 };
const DIET_SETS_COLLABORATIVE_CARBS = false; // the owner's question
function choicesOf(program: ProgramRow | null): ProgramChoices;
function customSplit(program: ProgramRow | null): { protein: number; carbs: number; fat: number } | null; // only when it's in use and adds up to 100
function programSteps(style: engine.ProgramStyle, editing: boolean): ProgramStep[];
function stepReady(step: ProgramStep, c: ProgramChoices): boolean;
function withDiet(c: ProgramChoices, diet: engine.MacroStyle): ProgramChoices;
function dailyProteinG(level: engine.ProteinLevel, training: engine.Training, trendKg: number): number;
function draftWeek(rows: PlanRows, choices: ProgramChoices, today: string): engine.WeekPlan | null; // what it would give; writes nothing
function carbShareOf(t: Pick<engine.EngineTargets, 'kcal' | 'proteinG' | 'carbG'>): number; // of the calories that aren't protein, 0–1
function startProgram(rows: PlanRows, choices: ProgramChoices, ids: { program: string }, at: At): PlanChange;
function editProgram(rows: PlanRows, choices: ProgramChoices, at: At): PlanChange;

// setup.ts
interface SetupDraft {
  unitMass: units.UnitMass;
  unitEnergy: units.UnitEnergy;
  sex: 'male' | 'female' | 'other';
  birthDate: string | null;
  heightCm: number | null;
  activity: 'sedentary' | 'lightly_active' | 'moderately_active' | 'very_active';
  weightKg: number | null;
  goal: GoalType;
  rateKg: number;
  diet: 'balanced' | 'high_protein' | 'keto' | 'custom';
  split: { protein: number; fat: number }; // carbs are the rest
}
type SetupStep =
  | 'welcome'
  | 'units'
  | 'sex'
  | 'birth-date'
  | 'height'
  | 'weight'
  | 'activity'
  | 'goal'
  | 'pace'
  | 'diet'
  | 'split';
const SETUP_RATES_KG = [0.25, 0.5, 0.75, 1];
const HEIGHT_CM = { min: 120, max: 230 };
const AGE_YEARS = { min: 13, max: 100 };
function newDraft(locale: string): SetupDraft; // lb in US, LR and MM; male, lightly active, lose, 0.5, balanced, 30/30
function setupSteps(d: SetupDraft, hasWeighIn: boolean): SetupStep[];
function setupReady(step: SetupStep, d: SetupDraft, today: string): boolean;
function aggressive(d: SetupDraft): boolean; // over 1% of body weight a week
function withSplit(d: SetupDraft, change: { protein?: number; fat?: number }): SetupDraft; // protein 10–50, fat 15–70, carbs never below 0: the other one gives way
function setUp(
  rows: PlanRows,
  d: SetupDraft,
  ids: { goal: string; program: string; weight: string },
  at: At,
): PlanChange & { profile: ProfileRow; weights: WeightRow[] };
```

**Rules the signatures don't show:**

- `startGoal` archives every active goal (`status` `archived`, `ended_at` now). The new one has `rate_unit` `mass_per_week`, `rate_value` 0 for maintain, `start_weight_kg` the current trend.
- A goal change copies the active program to a new row with the goal's `goal_type`, `rate_value`, `rate_unit` and `goal_id`, turns every other active program off, and issues `goal_change` targets from the result. Without a program it returns only goals.
- `editGoal` leaves alone what isn't given. A new rate also sets `rate_unit` to `mass_per_week`. The goal's type can't change. `reopenGoal` clears `ended_at`; a goal that's gone throws `This goal was deleted.`
- `startProgram` works without an earlier program, from the active goal (`diet_style` `balanced`, `protein_policy` `g_per_kg_bodyweight`). With neither it throws `Set a goal first.` It copies the earlier program's `diet_style`, `protein_policy` and goal columns. `editProgram` keeps the row's id, `started_at` and goal columns.
- Codes: diet `high_carb`, `low_carb`, `keto`, `custom`, `balanced`; protein `low`, `moderate`, `high`, `very_high`; the rest as named. `macro_style` null reads through `effectiveMacroStyle`.
- `day_plan`: coached and even: null. Coached with extra days: share 1.2 on those, 1 on the rest. Manual: `days`. Collaborative: `days`; when null, with the constant `false`, seven days of `{share: 1, carb: 0.5}` as the current app writes; with `true`, null, so the engine applies the diet. With `true`, choosing another diet also sets `days` back to null (`withDiet`); otherwise the stored days would hide the choice.
- Steps: coached `style diet floor training extra-days protein`; collaborative `style diet training protein days`; manual `style days`. Editing leaves out `style`. A custom split is only for coached: `programColumns` writes its three percentages with diet `custom` and nulls with any other, and choosing another style turns `custom` into `balanced`.
- `setUp`: diets map to `macro_style` / `protein_level`: `balanced` / `moderate`, high protein `balanced` / `high`, `keto` / `moderate`, `custom` / `moderate`. It makes the goal without a target, a coached program, `initial` targets and, only when the account has no weigh-in, today's. Its start weight is that weigh-in, or the newest day's average. It throws `This account is already set up.` when `rows.profile` isn't null.
- Issuing uses the rows as they'll be after the change (the new goal, program, profile and weigh-in), not as they were.

- [ ] **Fixtures.** In a fresh clone of the Flutter app at `b0977e5`, on a branch that isn't merged, add a Dart test that runs `savePlan`, `GoalService.{start,edit,reopen}`, `EngineOrchestrator.{startProgram,editProgram,completeCheckIn,previewCheckIn,checkInStatus}` against an in-memory database, seeded from the 12 scenarios of `engine_vectors.json`, and writes `plan_vectors.json`. A case is `{name, today, before: rows, call, args, after: rows, result}`, with random ids renamed in order (`goal-1`, `program-1`) and time stamps replaced by `now`. `GoalService` reads the real clock, so record the date it ran on as the case's `today`. At least 60 cases: every setup goal and diet for each sex; every program style with each diet, floor and training; extra days; a maintenance goal above, inside and below its range; a program with a custom split. `SOURCE` holds the revision.
- [ ] **Failing tests.** `plan-golden.test.ts`: every case's rows and result are equal, numbers exactly, apart from cases 2 and 3 of the table, which are listed by name with both results. `plan.test.ts`:
  - `targetsId('2026-11-03', 1)` is `e1a6dca5-e284-51fe-82e5-5b1555d08b53`; every id in `fixtures/sync/wire_rows.json` matches; 1,000 random dates match a `node:crypto` uuid v5.
  - Two active goals and two active programs: `startGoal` leaves one of each active, and `activeGoal` gives the same answer in any order of rows.
  - `editGoal({targetKg})` leaves `rate_value` bit for bit; `editGoal({rateKg})` on a `pct_per_week` goal gives `mass_per_week`.
  - `choicesOf(startProgram(…choices).programs[0])` is `choices`, for every combination of style, diet, floor, protein and training. The one exception: a collaborative program's null `days` come back as the seven default days while the constant is `false`.
  - The table above: each row's numbers, case 1 with the constant both ways (pass it as a last, defaulted parameter of `draftWeek` and the two writers, for the test).
  - `targetProblem('lose', 80, 80)` is `wrong-way`; `paceVerdict('lose', .0025)` and `.01` are `recommended`, `.002` `slow`, `.0105` `fast`.
  - `goalProgress`: past the target is `{share: 1, reached: true}`; gained while losing is `share` 0; `start === target` is null, never NaN.
  - `setupSteps`: no `pace` for maintain, `split` only for custom, no `weight` with a weigh-in. `setupReady('birth-date')` refuses 12 years and 364 days and accepts 13 years.
  - `issueTargets` gives no rows without a program, a profile or a weigh-in. Unreadable `day_plan` counts as none.
- [ ] Implement. No change under `src/engine` or `fixtures/engine`.
- [ ] **Check:** `run sh -c 'pnpm --filter @macrotracker/shared test:unit && pnpm typecheck && pnpm lint'`; `git diff --stat integration -- packages/shared/src/engine fixtures/engine` prints nothing.
- [ ] Commit `feat(shared): goals, programs, check-ins and setup, with the current app's results`.

### Task 2: Kit parts

**Files:** Create `packages/native-ui/src/{slider,wheel,time-chart,progress-bar}.tsx`. Modify `packages/native-ui/src/{index.ts,charts.tsx,icon.tsx}`. Create `apps/{mobile,mobile-macro}/jest/{expo-ui-slider,expo-ui-picker}.tsx` and map them in both `jest.config.js`. Tests: `apps/mobile/__tests__/native-ui/{inputs,time-chart,charts}.test.tsx`.

**Consumes:** `@expo/ui/community/{slider,picker}`. The iOS wheel tags its items with `String(value)`, so items must have string values or nothing is selected.

**Produces:**

```ts
SliderRow({ title, value, valueText, min, max, step, onChange, testID }: {…; valueText: string; onChange: (v: number) => void })
interface WheelColumn { key: string; label: string; items: readonly { value: string; label: string }[]; value: string; onChange: (v: string) => void }
Wheels({ columns }: { columns: readonly WheelColumn[] })            // side by side: the system's wheels on iOS, its drop-down on Android
ProgressBar({ share, color?, height? })                             // 0–1, clamped; only a picture, hidden from screen readers
interface ChartBar { key; label; value; text; target?: number }     // `target`: a line across that bar
BarChart({ …, initialKey?: string, showSelected?: boolean })        // selected at first (the newest without it); false: no readout above
interface TimePoint { date: string; value: number }
TimeChart({ line, dots?, label, valueText, dateText, height?, width?, color? }: {
  line: readonly TimePoint[]; dots?: readonly TimePoint[]; label: string;
  valueText: (p: { date: string; line: number | null; dot: number | null }) => string; dateText: (date: string) => string; … })
```

`TimeChart` spaces points by date, not by entry. Touching it, or dragging sideways, reads out the nearest date in the line above it; at first that's the newest. A vertical drag still scrolls the page. Icons to add: `check-in` (`calendar.badge.checkmark` / `event_available`), `weight` (`scalemass` / `monitor_weight`), `goal` (`flag` / `flag`), `warning` (`exclamationmark.triangle` / `warning`).

- [ ] **Failing tests:** a slider reports its value and is announced by `title` and `valueText`; `SliderRow` rounds what the system gives to the nearest step (0.0055, not 0.0055000001). Each wheel has its label, shows its selected item, and reports the string. `BarChart` with a `target` higher than every bar still draws the target inside the chart; `initialKey` is selected first; a bar without a target has no line; existing charts are unchanged. `TimeChart` with no points, one point and equal values draws without NaN; two points ten days apart and one a day later are spaced 10 : 1; touching reads out that date; its accessibility label has `label` and the newest value. `ProgressBar` of −1, 2 and NaN is 0, 1 and 0.
- [ ] Implement; no `Platform.OS` outside the kit, nothing named after nutrition or fitness.
- [ ] **Check:** `run sh -c 'pnpm lint && pnpm typecheck && pnpm --filter @macrotracker/mobile test:unit && pnpm --filter @macrotracker/mobile-macro test:unit'`, and `make macro-export`.
- [ ] Commit `feat(native-ui): sliders, wheels, progress and a chart over time`.

---

## Phase B

### Task 3: The data layer

**Files:** Create `apps/mobile-macro/src/data/{plan,plan-actions,plan-hooks,plan-keeper}.ts(x)`, `apps/mobile-macro/test/{plan-rows,two-apps}.ts`, `apps/mobile-macro/__tests__/data/{plan,plan-actions,plan-hooks}.test.ts(x)`, `apps/mobile-macro/__tests__/sync/two-apps-plan.test.ts`. Modify `apps/mobile-macro/src/data/{macro-data.ts,provider.tsx,diary.ts,types.ts}`, `apps/mobile-macro/src/prefs/prefs.ts`, `apps/mobile-macro/__tests__/sync/two-apps.test.ts` (its `OldApp` moves to `test/two-apps.ts`; no assertion changes).

**Consumes:** `plan.*` from Task 1; `MacroData`, `useActions`.

**Produces:**

```ts
// plan.ts — reads, tested on sql.js without React
const PLAN_TABLES: readonly LocalTable[]; // user_profile goals programs targets weight_entries log_entries app_meta sync_state
function isSynced(data: MacroData): boolean; // sync_state.last_synced_at is set
function planRows(data: MacroData): plan.PlanRows;
interface PlanView {
  /** False until the first full sync: then `replay`, `estimate` and `checkIn` are null, whatever is stored. */
  synced: boolean;
  profile: plan.ProfileRow | null;
  goal: plan.GoalRow | null;
  program: plan.ProgramRow | null;
  replay: engine.EngineReplay | null;
  checkIn: engine.CheckInStatus | null;
  checkInDow: number;
  hasTargets: boolean;
}
function planView(data: MacroData, today: string): PlanView;

// plan-hooks.ts — null means the data isn't open, as in hooks.ts
usePlan(): PlanView | null
useGoals(): plan.GoalRow[] | null                       // newest first
useCheckInPreview(): plan.CheckInPreview | null | undefined      // undefined: nothing to go on yet
useCurrentWeek(): (DayTargets | null)[] | null          // Monday first: what each weekday has now, from the targets in effect today
useLikelyPartialDays(lookbackDays: number | null): { date: string; kcal: number; marked: boolean }[] | null   // newest first
useProgramDraft(choices: plan.ProgramChoices): engine.WeekPlan | null
useWeights(): plan.WeightRow[] | null                   // newest date first, then newest made
useSetupNeeded(): boolean                               // ready, synced, no profile, not skipped by this account

// added to useActions()
startGoal(choice: plan.GoalChoice): Promise<void>
editGoal(change: { targetKg?: number | null; rateKg?: number }): Promise<void>
reopenGoal(id: string): Promise<void>
deleteGoal(id: string): Promise<void>                   // never the active one
startProgram(choices: plan.ProgramChoices): Promise<void>
editProgram(choices: plan.ProgramChoices): Promise<void>
completeCheckIn(): Promise<void>
setPartialDay(date: string, partial: boolean): Promise<void>
setUp(draft: plan.SetupDraft): Promise<void>
skipSetup(accountId: string): Promise<void>             // on this phone only (prefs)
saveProfile(change: Partial<Pick<plan.ProfileRow, 'sex' | 'birth_date' | 'height_cm' | 'activity_seed'>>): Promise<void>
setCheckInDay(dow: number): Promise<void>               // targets_update_dow
logWeight(w: { kg: number; date?: string }): Promise<string>     // 20–500 kg, not after today; today when left out
deleteWeight(id: string): Promise<plan.WeightRow | null>
restoreWeight(row: plan.WeightRow): Promise<void>

// plan-keeper.tsx, mounted once inside MacroDataProvider
PlanKeeper(): null
```

- `LocalTable` gains `'sync_state'`; the provider calls `data.changed(['sync_state'])` when the sync status's `lastSyncedAt` changes. `isSynced` always reads the database: the status keeps an old time after Reset, the database doesn't.
- The replay is `data.cached('replay:' + today, …)` over the four tables it uses, so logging food recalculates it once however many screens are open.
- `PlanKeeper` issues the `initial` targets when the account is synced and has a profile, a program and a weigh-in, but no targets at all. This is the only automatic write. Running it twice writes once.
- `saveProfile` changes the profile row only: no program, no targets (Decision 4).
- Every plan action first checks `isSynced` and rejects with `Your account is still syncing to this phone. Try again when it’s done.`
- `partialDays` in `diary.ts` uses `plan.parsePartialDays`. `Prefs` gains `setup_skipped: string[]`, the accounts that skipped setup on this phone.

- [ ] **Failing tests:**
  - Not synced: `planView` has no replay or check-in even with every row there; each plan action rejects and `writes` is empty; `logWeight` works. After `store.setMeta({lastSyncedAt})` and `changed(['sync_state'])`, `usePlan` updates. After `store.reset()` it's unsynced again at once.
  - `startGoal`: exactly one `data.write`, holding the archived goal, the new goal, both programs and seven targets; the row in effect today equals `plan.weekFor`. A `write` that rejects leaves every table as it was.
  - Issued twice the same day: seven rows, not fourteen. `now` just before and after local midnight, in `Pacific/Auckland` and `America/Los_Angeles`: the effective date is the local day.
  - `setPartialDay` keeps other marked days and changes `replay`; `completeCheckIn` after it uses the new estimate.
  - `setUp` when a profile arrived meanwhile rejects and writes nothing. `logWeight` refuses 0, 19.9, 500.1, NaN and tomorrow. `deleteWeight` then `restoreWeight` gives back the same row.
  - `PlanKeeper`: a synced account with everything but targets gets `initial` ones once; an unsynced one gets none; one with only old targets gets none.
  - Two apps, over the seeds the diary's test uses: goals, program edits, check-ins and marked days edited offline in both converge, and after one more plan change here exactly one goal and one program are active on both.
- [ ] Implement. Commit `feat(macro): goals, programs, check-ins and weigh-ins in the data layer`.

### Task 4: App parts, words and routes

**Files:** Create `apps/mobile-macro/src/plan/{flow,options,week-targets}.tsx`, `src/plan/words.ts`, `src/ui/weight.ts`, `src/setup/setup-gate.tsx` (renders null), the stub screens below, their route files, and `__tests__/{plan/parts,plan/words,ui/weight}.test.ts(x)`. Modify `app/_layout.tsx`, `app/(settings)/_layout.tsx`, `app/(tabs)/_layout.tsx` (mounts `SetupGate`), the `_layout.tsx` of `(dashboard)`, `(strategy)` and `(body)`, `src/navigation/{routes.ts,tab-stack.tsx}`, `src/ui/macro-colors.ts`, `__tests__/navigation/routes.test.tsx`, `__tests__/ui/macro-colors.test.ts`. Move `src/screens/dashboard.tsx` to `src/dashboard/dashboard-screen.tsx`.

| Address                        | Presented as                   | Screen file (stub here)                             | Filled by |
| ------------------------------ | ------------------------------ | --------------------------------------------------- | --------- |
| `/`                            | tab                            | `src/dashboard/dashboard-screen.tsx`                | 5         |
| `/body`                        | tab                            | `src/body/body-screen.tsx`                          | 6         |
| `/log-weight`                  | sheet                          | `src/body/log-weight-screen.tsx`                    | 6         |
| `/strategy`                    | tab                            | `src/strategy/strategy-screen.tsx`                  | 7         |
| `/past-goals`, `/partial-days` | pushed in Strategy             | `src/strategy/{past-goals,partial-days}-screen.tsx` | 7         |
| `/check-in`                    | sheet                          | `src/check-in/check-in-screen.tsx`                  | 8         |
| `/goal?mode=new\|edit`         | sheet                          | `src/goal/goal-flow-screen.tsx`                     | 9         |
| `/program?mode=new\|edit`      | sheet                          | `src/program/program-flow-screen.tsx`               | 10        |
| `/setup`                       | full screen, no swipe to close | `src/setup/setup-screen.tsx`                        | 11        |
| `/profile`                     | pushed in Settings             | `src/settings/profile-screen.tsx`                   | 11        |

**Produces:**

```ts
routes.goal(mode: 'new' | 'edit'); routes.program(mode: 'new' | 'edit'); useFlowMode(): 'new' | 'edit'
TabStack({ root, title, screens?: Record<string, string> })      // titles of what's pushed

FlowScreen({ title, step, steps, onBack, onClose, button, onButton, disabled?, busy?, error?, secondary?, children })
  // progress bar and "Step 2 of 6" for screen readers; question scrolls; one button stays at the bottom;
  // onBack null on the first step; the phone's back button does onBack; focus moves to the new question;
  // a second tap while busy does nothing
Question({ title, detail?, children })
OptionList<T extends string>({ name, options, value, onChange }: { options: readonly { value: T; title: string; detail?: string }[]; value: T | null; … })
WeekTargets({ days, today, dates? }: { days: readonly (Macros | null)[]; today: number | null; dates?: readonly string[] })
  // Monday first; today is 0–6; null days say "No target"
function blockHeights(m: Macros, room: number, least: number): [protein: number, carbs: number, fat: number]
MacroColor.onFill: string                                        // text on `fill`, at least 4.5:1

useWeightUnit(): { unit: 'kg' | 'lb'; format(kg): string; number(kg): string; change(kg): string; perWeek(kg): string; parse(text): Amount /* in kg */ }

// words.ts
goalTitle(goal, trendKg | null, w): string        // "Lose to 72.0 kg", "Gain Weight", "Maintain at 80.0 kg"
goalDetail(goal, trendKg | null, today, w): string | null
programTitle(program): string                     // "Coached · Low-Carb"
STYLES, DIETS, PROTEINS, FLOORS, TRAININGS        // { value, title, detail } in the order they're offered
CHECK_IN_DAYS                                     // { value: '0'…'6', label: 'Monday'… }
```

- **Week's targets**, as the spec has it: a column a day with the weekday's letter, calories above, then protein, carbs and fat blocks whose heights follow their share of the day's calories, each at least tall enough for its number. Soft tints; today has the full colors and a dot under its letter. At large text it's a row per day instead. Each day is one element: "Tuesday, today: 2,050 kcal, 144 grams protein, 240 grams carbs, 57 grams fat".
- `blockHeights` ports `WeekTargetsGrid.tileHeights`: the three add up to `room`, and all-zero macros split it evenly.
- Text for the choices: Coached "We work out your calories and macros from your goal and choices."; Collaborative "You shape each day; we keep the week’s calories on track with your goal."; Manual "You enter every number. Check-ins don’t change them." Balanced "Carbs and fat in equal parts"; Low-Fat "Less fat, more carbs"; Low-Carb "Fewer carbs, more fat"; Keto "Very few carbs, mostly fat". Protein Low, Moderate, High, Extra High. Floors Standard, Low, None. Training "None or Light Activity", "Lifting", "Cardio", "Cardio and Lifting".

- [ ] **Failing tests:** every address in the table opens (add them to `routes.test.tsx`'s list), a link to a sheet has the tabs under it, `/past-goals` goes back to `/strategy` and `/profile` to `/settings`. That test finds the Diary's day through `Placeholder`, which is going away: read it from its `HeaderActions` stand-in instead, and drop "say where they are for now". `FlowScreen`: the phone's back button goes a step back, then closes; two taps call `onButton` once; an error is announced. `blockHeights` for 144/184/82, 192/0/0 and 0/0/0. `WeekTargets`: labels with and without targets, in kJ, and rows at large text. `onFill` contrast for all colors in both schemes. `useWeightUnit`: 80 kg in lb is "176.4 lb"; `parse('72,5')` with a comma phone; `change(-0.4)` has a real minus sign; `perWeek`. `goalDetail` for each goal type, reached, no target, and `pct_per_week`.
- [ ] Implement. Commit `feat(macro): routes, the step-by-step flow and the week's targets`.

---

## Phase C

All seven run at once. Each owns its folder under `src/` and the same-named folder under `__tests__/`, and nothing else unless listed. Screen tests use `test/app.ts` and `test/kit.tsx` with real data and writes; `test/plan-rows.ts` (Task 3) has `seedPlan(data, {…})` for an account with a goal, a program, 30 days of diary and weigh-ins, and targets. Every screen shows `<DataNotice />` while a hook gives null, and, when `usePlan().synced` is false, `Your plan appears once your whole account is on this phone.` with a spinner, or why the sync stopped with Try Again.

### Task 5: Dashboard

**Files:** `src/dashboard/**`, `__tests__/dashboard/**`. **Consumes:** `usePlan`, `useDiaryDay`, `useDiaryWeek`, `useWeights`, `DayTotals`, `BarChart`, `LineChart`, `routes`.

- **Check-in row** at the top only when `checkIn.isDue`: "Weekly Check-In", "Your new targets are ready to review"; opens `/check-in`.
- **Today**, as it is now: tapping the number switches between left and eaten; Set Up Targets without targets.
- **This Week:** Monday to Sunday, each bar against that day's target. A header menu: Calories, Protein, Carbs, Fat. Today is selected at first. Tapping a bar shows that day in the line above: "Tue, Dec 22 · 1,840 of 2,050 kcal". Future days are empty; a week without targets has no lines.
- **Trends:** Weight Trend and Expenditure for the last 7 days, each with its line and newest value; they open Body and Strategy. Without a weigh-in, one row: Log Weight.
- **Last 7 Days:** the seven days ending today, two rows of marks, Food Logged and Weigh-Ins, with "5 of 7". A mark has a shape as well as a color.
- Insights and Body Metrics come with part 3: no row for them yet.

Pure part, `src/dashboard/week.ts`: `weekBars(week: DiaryWeekDay[], show: 'kcal' | 'protein_g' | 'carb_g' | 'fat_g', energy: Energy): ChartBar[]`; `lastSeven(today, logged: ReadonlySet<string>, weighed: ReadonlySet<string>): { date: string; food: boolean; weight: boolean }[]`.

- [ ] **Failing tests:** due, early and not due (the row shows only when due); each menu choice changes bars, targets and readout; kJ in the readout; tapping Wednesday reads Wednesday; `lastSeven` over a month's end and across a clock change; no weigh-ins, no targets, one day of history; before the first sync Today still works and Trends says it's syncing; a double tap on the check-in row opens one sheet.
- [ ] Commit `feat(macro): the full Dashboard`.

### Task 6: Body: weight

**Files:** `src/body/**`, `__tests__/body/**`. **Consumes:** `useWeights`, `usePlan`, `logWeight`, `deleteWeight`, `restoreWeight`, `useWeightUnit`, `TimeChart`, `GroupedList`, `SwipeRow`, `MenuRow`, `UndoBar`.

- **Body:** + in the bar opens Log Weight. The trend weight now and a 30-day chart: the trend as a line, weigh-ins as dots. Then every weigh-in, newest first, grouped by month, virtualized. A row has the date and weight, "From Apple Health" for that source, a … menu with Delete Weigh-In, and the same on a swipe. Undo for six seconds, only for the account it was deleted from, as in the Diary.
- **Log Weight:** a sheet with Cancel and Save: Weight (focused, decimal keypad, the last one as placeholder) and Date (the system's picker, today at first, nothing later). Several on one day are kept and averaged; the footer says so when the day has one. Save is off while the field can't be read, and never writes 0.

Pure part, `src/body/weights.ts`: `byMonth(rows, today): GroupedSection<WeightRow>[]`; `trendChart(replay, today, days = 30): { line: TimePoint[]; dots: TimePoint[] }`.

- [ ] **Failing tests:** "72,5" and "160.2" lb are stored in kg; 5 kg and 700 kg say `Enter a weight between 20 and 500 kg.` (in the account's unit); a past date; the sheet open over midnight, date untouched, saves to the new day; date changed, then midnight: keeps the date; Cancel with text asks; two taps on Save log once; a failed save stays open; delete, Undo, and Undo after switching accounts does nothing; no weigh-ins; before the first sync weigh-ins show and the trend doesn't.
- [ ] Commit `feat(macro): weigh-ins and the weight trend`.

### Task 7: Strategy, past goals, partly logged days

**Files:** `src/strategy/**`, `__tests__/strategy/**`. **Consumes:** `usePlan`, `useDiaryWeek`, `useGoals`, `useLikelyPartialDays`, `reopenGoal`, `deleteGoal`, `setPartialDay`, `setCheckInDay`, `WeekTargets`, `words.ts`, `ProgressBar`, `routes`.

In order:

1. **Check-In.** Due: a card, "Your weekly check-in is ready", with Check In. Otherwise a row: "Next Check-In", "Monday, in 3 days"; within two days before it, a Check In Early row under it. `PickerRow` Check-In Day.
2. **Goal:** title, progress bar with start and target, "4.2 kg to go · about Mar 14, 2027". A menu: Edit Goal, New Goal. Maintain shows its range and which way it's going. Reached: "You’ve reached your target. Set a new goal when you’re ready."
3. **This Week’s Targets:** `WeekTargets` for this Monday to Sunday, each day with the targets in effect that day; days before the first targets say so.
4. **Program:** style and diet, when it began; Edit Program, New Program.
5. **Estimate:** expenditure a day and its ±, "Based on your logging" or "Still learning, partly a formula"; trend weight; weigh-ins and logged days in the last 14 days; Partly Logged Days; Past Goals.

Without a profile: Set Up Your Plan, opening `/setup`. With a profile but no goal or program: a row for what's missing. Without a weigh-in: Log Weight.

- **Past Goals:** the current one, then earlier ones with their dates, each with a … menu: Reopen Goal and Delete Goal. Both ask first; reopening says that it changes today's targets.
- **Partly Logged Days:** all history, newest first, a `SwitchRow` each: "Leave out Tue, Dec 1", "640 kcal logged". The estimate is at the top and follows each switch. Marked days still show in the Diary.

- [ ] **Failing tests:** each check-in state, with today on, before and after the check-in day; the day picker changes "Next Check-In" at once; every goal type, reached, and one with no target; a program begun mid-week; each missing piece alone; `status` `completed` is listed as past; reopening leaves one active goal and new targets; Delete removes only that goal; a goal deleted on another phone while its menu is open says so; leaving out a day changes the estimate shown; malformed `partial_days`.
- [ ] Commit `feat(macro): Strategy, past goals and partly logged days`.

### Task 8: Check-In

**Files:** `src/check-in/**`, `__tests__/check-in/**`. **Consumes:** `useCheckInPreview`, `useCurrentWeek`, `useLikelyPartialDays(engine.PARTIAL_LOOKBACK_DAYS)`, `setPartialDay`, `completeCheckIn`, `useSyncStatus().syncNow`, `WeekTargets`.

- One sheet, "Weekly Check-In". **Last 7 Days:** average eaten with "5 of 7 days logged"; trend weight with its change and weigh-ins; expenditure with "up 40 kcal since your last check-in" (under 10 kcal: "about the same"). **Partly Logged Days**, if any: a switch each to leave it out, which updates the new targets at once. **New Targets:** the new week, then a row per day with old → new calories, and protein, carbs and fat where they changed. "Your targets stay the same" when none did.
- Accept and Not Now stay at the bottom. Opening it starts a sync, and the figures follow what arrives. Accept uses what's on the phone at the tap. A manual program says that check-ins don't change its numbers.
- `src/check-in/changes.ts`: `weekChanges(before: readonly (Macros | null)[], after: engine.WeekPlan): { weekday: number; before: Macros | null; after: Macros; same: boolean }[]`.

- [ ] **Failing tests:** numbers and signs against `plan.checkInPreview`; leaving out a day changes the new targets without closing, and Not Now keeps the day marked and the targets as they were; Accept writes seven `check_in` rows for the day of the tap, closes, and the Dashboard's row goes; two taps write once; a failed write stays open and says why; opened with nothing to go on it says what's missing; accepted on another phone while open: the old column follows; screen readers hear "Monday: 2,100 to 2,050 kcal".
- [ ] Commit `feat(macro): the weekly check-in`.

### Task 9: Goal

**Files:** `src/goal/**`, `__tests__/goal/**`. **Consumes:** `FlowScreen`, `Question`, `OptionList`, `Wheels`, `SliderRow`, `plan.{PACE,…}`, `startGoal`, `editGoal`, `usePlan`, `useUnsavedChanges`, `routes.program('new')`.

- **New:** type (Lose, Maintain, Gain Weight) → target (maintain: the weight to stay at, with the calories it moves between and what "maintain" does) → pace → summary → done. **Edit** starts at the target; the type can't change, and says that a new goal is the way.
- Target: two wheels, whole and tenths, in the account's unit, 30–250 kg (66–550 lb). On the wrong side of the trend, Next is off and says why. Pace: a slider of 0.05% steps up to the limit, with the amount a week, the share of body weight and the verdict in words: "In the recommended range", "Faster than recommended: harder to keep up, and more likely to cost muscle" (gain: "with more fat gain"), "Slower than most people choose. That’s fine."
- Summary: target, rate, estimated finish, starting calories; maintain: range and first direction. Then "Your goal is set": Set New Program, or Done. Without a program, only Set New Program.
- Without a weigh-in: "Log your weight first", with Log Weight.

- [ ] **Failing tests:** each path's steps and what's saved; editing only the target leaves the rate bit for bit, and opening then saving with nothing changed writes nothing; changing type resets the target; 0.5 kg a week at 80 kg opens at 0.625% and isn't rounded unless moved; wrong side in lb; the summary's finish and calories equal `plan.goalForecast`; closing halfway asks and writes nothing; a failed save stays on the summary; a goal archived on another phone while editing says so.
- [ ] Commit `feat(macro): set and edit a goal`.

### Task 10: Program

**Files:** `src/program/**`, `__tests__/program/**`. **Consumes:** `plan.{choicesOf,programSteps,stepReady,…}`, `useProgramDraft`, `startProgram`, `editProgram`, `FlowScreen`, `OptionList`, `SliderRow`, `WeekTargets`, `useEnergy`.

- One screen per `ProgramStep`, starting from the current choices. Floor shows its calories (Standard: 1,500 male, 1,200 otherwise; Low: `engine.lowFloorKcal`, "Take care with this one"); None is offered only when the program has it. Protein shows about how many grams a day. Extra Days: Spread Evenly, or More on Some Days with the weekdays and "The week’s total stays the same". Next is off until one is chosen. Diet offers Custom, with its split, only when the program has one and is coached.
- Days: the seven with their targets. Tapping one opens it in the flow, Back returns. Collaborative: two sliders, Calories (60–150% of an average day) and Carbs (5–95% of what isn't protein), with that day's targets following. A first change to a day starts all seven from `plan.carbShareOf` of the draft week, so the others don't move. Manual: calories in the account's unit and grams, with Use for Every Day; Next is off until all seven are set.
- After saving, "Your Program Is Ready": the week and how it was worked out (expenditure, then the average target), and Done. No artificial wait.
- Without a goal it says to set one first, and opens that flow.

- [ ] **Failing tests:** steps for each style, new and edit; opening and saving with nothing changed writes nothing; cases 1 and 3 of the owner's table through the screens; switching a custom program to Collaborative and back; changing one collaborative day keeps the week's total and moves no other day's carb share; manual in kJ stores kcal, refuses 10,001 kcal and 1,001 g, accepts 0; Use for Every Day; a program replaced on another phone while editing says so and writes nothing; closing halfway asks.
- [ ] Commit `feat(macro): set and edit a program`.

### Task 11: First-time setup, Profile, Check-In Day

**Files:** `src/setup/**`, `src/settings/{profile-screen,settings-screen}.tsx`, `__tests__/setup/**`, `__tests__/settings/profile.test.tsx`. **Consumes:** `plan.{newDraft,setupSteps,setupReady,setUp,…}`, `useSetupNeeded`, `setUp`, `skipSetup`, `saveProfile`, `setCheckInDay`, `Wheels`, `DateTimePicker`.

- `SetupGate` opens `/setup` once when `useSetupNeeded()` turns true: after sign-in, once the first sync shows an account without a profile. It never opens over another sheet; it waits until that closes.
- Welcome (Get Started, Skip for Now) → units → sex ("Other uses the average of the two formulas") → birth date → height (cm, or feet and inches) → weight → activity → goal → pace → diet → split → Start Tracking. Pace has the four choices and warns above 1% of body weight a week: "That’s over 1% of your body weight a week: hard to keep up, and more likely to cost muscle." Skipping is remembered for this account on this phone; Set Up Targets and Strategy open it again.
- Finishing lands on the Dashboard with targets. If the account gets a profile meanwhile, it closes and says "This account was set up on another device."
- **Settings:** Profile opens Sex, Birth Date, Height, Activity; Save, and leaving with changes asks. Footer: "This only changes the starting estimate. Your goal, program and today’s targets stay as they are." Check-In Day is a `PickerRow` under Tracking. Both rows are hidden without a profile; then Settings has Set Up Your Plan.

- [ ] **Failing tests:** doesn't open before the first sync, with a profile, or after skipping, and does for a second account on the same phone; opens once; steps for each goal and diet; a whole run saves the profile, goal, program, weigh-in and seven `initial` targets in one write; an account with weigh-ins skips that step and adds none; a profile arriving on the last step; lb with a 5 ft 7 in height; back keeps every answer; killed halfway, nothing is written; case 2 of the owner's table: editing the profile writes one row; a US phone starts in lb.
- [ ] Commit `feat(macro): first-time setup, and the profile in Settings`.

---

## Phase D

### Task 12: Verify, docs

**Files:** `apps/mobile-macro/.maestro/**`, `apps/mobile-macro/README.md`, `CLAUDE.md`, `docs/mobile-install.md`, and fixes anywhere, with nothing else running.

- [ ] Maestro on the simulator, beside part 1's flows (its Task 10 sets up `.maestro` and `macro-e2e-ios`; if that hasn't merged, wait for it): `setup-new-account`, `weigh-in`, `goal-and-program`, `check-in` (with a seeded account whose check-in is due).
- [ ] A real two-app run: the current app and this one on one test account. Same estimate, same targets, a check-in in each, then a goal change in each while offline.
- [ ] Screenshots of every screen here in light, dark, the largest text and more contrast, each one looked at. Wheels, sliders and menus on the simulator, since tests replace them.
- [ ] Three years of generated history on an iPhone: time to open the Dashboard and to log a food.
- [ ] README: the new folders, hooks and actions, and that `plan-actions.ts` writes too. `CLAUDE.md`: `packages/shared/src/plan` follows the app like the engine, its fixtures, and the first-sync rule. Remove `Placeholder` if nothing uses it.
- [ ] The whole suite: `make lint typecheck test-unit macro-export`. One review against Review Focus, one fix pass, PR to `integration`, squash.

## Decisions

Where the spec is silent, the current app's behavior is the default. Each says what a wrong guess costs.

1. **Weight is part of this part, the rest of Body isn't.** The spec puts weight here and measurements, photos and Insights in part 3, so their rows are absent until then. Cost: none, only order.
2. **Rules in `packages/shared/src/plan`, not the engine or the app.** The spec asks for goals and programs there with fixtures. The server keeps its own copy of the check-in for now. Cost: a later cleanup to share it.
3. **The engine's state isn't stored.** The current app saves it; this one replays, as the server does. Cost: a cache table later, if three years is slow.
4. **Editing the profile doesn't issue new targets.** They follow at the next check-in. The current app issues them at once, but its form also edits the plan, and issuing counts as a check-in, which would move the next one. Cost: one line in `saveProfile`, and up to a week's wait for the person meanwhile.
5. **A new or edited goal or program issues targets at once and counts as a check-in**, as now. Cost: small, one rule.
6. **Several active goals or programs: the newest is used, and the next change turns the others off.** The current app fails on two active goals, which two offline phones can make. Opening a screen never repairs it by itself. Cost: small.
7. **A custom split stays available for a coached program that has one**, as No Floor does. New ones are made only in setup, as now. Cost: one more option in a list.
8. **Setup asks one question a screen**, so more screens than today with the same questions. It has no target weight, as now; Edit Goal adds one. Cost: merging two steps.
9. **Setup skips the weight question when the account has a weigh-in**, such as one from a Fitness import. Cost: the first estimate starts from an old weight if it's stale; the next weigh-in fixes it.
10. **Weigh-ins are added and deleted, not edited**, as now and on the web. Limits are 20–500 kg; the current app takes any number above 0. Cost: an edit sheet later.
11. **Check-in days left out are saved at the switch, not at Accept**, as now. Cost: small.
12. **Tapping a bar in This Week reads that day out in place** and doesn't leave the Dashboard. "Shows that day" could also mean opening the Diary. Cost: one `onPress`.
13. **Check In Early and the next check-in's date are on Strategy**, since the current app has them and the spec names only the due card. Cost: two rows to remove.
14. **The weight chart shows 30 days**, as now; longer ranges are in Insights. Cost: small.
15. **Low-Fat is the name everywhere.** The current app calls the same diet Low-fat in one place and High-carb in another. Cost: a word.
16. **Manual targets are typed in the account's energy unit.** The current app takes kcal even in a kJ account. Cost: small.
17. **Starting a goal needs a weigh-in.** The current app assumes 75 kg without one. Cost: small.
18. **Apple Health:** deleting a weigh-in here leaves the record the current app sent to Health, as deleting on the web does. Part 4 handles Health. Cost: a leftover record in Health.
