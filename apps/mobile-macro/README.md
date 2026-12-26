# MacroTracker app

The diary app for the server in this repo (Expo, iPhone first), beside Fitness (`apps/mobile`) and built the same way:
`packages/native-ui` for the look, `packages/mobile-core` for sign-in and sync, `packages/shared` for the rules. Plan:
`docs/superpowers/plans/2026-12-22-macro-app-1-diary.md`, `2026-12-23-macro-app-2-plan.md` and
`2026-12-24-macro-app-3-body.md`. Targets: `make macro-dev`, `macro-export`, `macro-ios`,
`macro-apk-preview`, and `macro-e2e-ios` for the flows in `.maestro/` (`docs/mobile-install.md`, "End-to-end tests").

## Where things are

| Path                                                   | What                                                                                                |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `app/`                                                 | Routes only. Tabs in `(tabs)/`, Settings' sheet in `(settings)/`                                    |
| `src/navigation/routes.ts`                             | Every address with params: `routes.…` to push, hooks to read them back                              |
| `src/navigation/log-tab.ts`                            | The search button beside the tabs                                                                   |
| `src/data/hooks.ts`                                    | Live reads, for screens                                                                             |
| `src/data/provider.tsx`                                | `useActions()` (every write), `useDataState()`, `useReferenceFoods()`                               |
| `src/data/pick.ts`                                     | What's picked in Log Food, with its macros                                                          |
| `src/data/types.ts`                                    | `Food`, `Recipe`, `DiaryEntry`, `DiaryDay`, `PickedItem`, …                                         |
| `src/data/{macro-data,foods,diary,recipes,actions}.ts` | The same without React, tested on sql.js                                                            |
| `src/log/{diary-date,basket}.tsx`                      | The Diary's day; the foods picked and not logged yet                                                |
| `src/log/*-screen.tsx`                                 | Log Food, Picked Foods, Amount, Quick Add and Barcode                                               |
| `src/off`                                              | Open Food Facts: requests and limits, and why there's no answer                                     |
| `src/ui/{food-row,format}`                             | A food's row; numbers and times as the phone writes them                                            |
| `src/ui/{today,data-notice}`                           | `useToday()`; what to show while a hook gives null                                                  |
| `src/ui/energy.ts`                                     | `useEnergy()`: calories shown and typed in the account's unit                                       |
| `src/db/`                                              | Schema, migrations, and copying in the bundled USDA foods                                           |
| `src/move/`                                            | Move From the Old App: only reads a copy of that app's database                                     |
| `src/health/`                                          | Apple Health and Health Connect: `sync.ts` compares the diary with what was sent                    |
| `src/prefs/prefs.ts`                                   | This phone's settings (`Prefs`)                                                                     |
| `test/`                                                | `testData()` for the data layer, `app.ts` for the whole app                                         |
| `src/diary/`                                           | The Diary, Diary Hours, a day's totals (`DayTotals`), and times and numbers in words (`format.ts`)  |
| `src/settings/`                                        | Settings' screens, Sign In and Change Server; `connect.ts` words errors                             |
| `src/data/{plan,plan-hooks,plan-actions}.ts`           | The plan: what's read, the hooks over it, and every write to it                                     |
| `src/data/plan-keeper.tsx`                             | Issues an account's first targets once it has all they need                                         |
| `src/{dashboard,strategy,body,check-in}/`              | Those screens                                                                                       |
| `src/{setup,goal,program}/`                            | The step-by-step flows, built from `src/plan/{flow,options}.tsx`                                    |
| `src/plan/`                                            | Parts and words they share: `WeekTargets`, `FlowScreen`, `OptionList`                               |
| `src/ui/sync-notice.tsx`                               | In place of anything worked out from the whole account, until it's here                             |
| `src/data/body-hooks.ts`                               | Measurements and Insights, live                                                                     |
| `src/{measurements,insights}/`                         | Those screens                                                                                       |
| `src/photos/`                                          | Progress photos: their own database and sync (`stores.ts`, `provider.tsx`), and the screens (`ui/`) |
| `test/photo-kit.ts`                                    | A fake camera, files and photo server, there in every test                                          |
| `test/plan-rows.ts`                                    | `seedPlan(data, …)`: an account with a goal, program, history and targets                           |
| `test/network.ts`                                      | Servers at addresses, for tests of the whole app that sync                                          |

## Reading

Null means the data isn't open: show `<DataNotice />`. `undefined` means there's no such thing.

```ts
useDiaryDay(date): DiaryDay | null            // {date, entries, totals, targets, partial}
useDiaryWeek(date): DiaryWeekDay[] | null     // Monday to Sunday
useTargets(date): DayTargets | null
useFoods(): Food[] | null                     // My Foods
useFood(id): Food | null | undefined
useFoodByBarcode(code): Food | null | undefined
useFoodSearch(q): {foods: Food[], corrected: string | null} | null
useRecentFoods(limit?): {key, food, option, amount}[] | null
useFavorites(): Food[] | null
useRecipes(): Recipe[] | null
useRecipe(id): RecipeDetail | null | undefined
useProfile(): SyncRow<'user_profile'> | null | undefined
useMeta(key): string | null | undefined       // synced settings, such as food_regions
useDiaryHours(): {from, to}
useToday(): string
```

The plan, from `src/data/plan-hooks.ts`:

```ts
usePlan(): PlanView | null                    // {synced, profile, goal, program, replay, checkIn, checkInDow, hasTargets}
useGoals(): GoalRow[] | null
useWeights(): WeightRow[] | null
useCurrentWeek(): (DayTargets | null)[] | null // Monday first
useCheckInPreview(): CheckInPreview | null | undefined
useLikelyPartialDays(lookbackDays): PartialDay[] | null
useProgramDraft(choices): WeekPlan | null     // the week those choices would give
useSetupNeeded(): boolean
```

Measurements and Insights, from `src/data/body-hooks.ts`, and photos, from `src/photos/provider.tsx`:

```ts
useMetrics(), useInsights(), useInsightsRange()
usePhotoRows(): readonly PhotoRow[] | null
usePhotoState(): 'loading' | 'ready' | 'other-account' | 'error'
usePhotoSync(): {served, waiting, failed}
```

Nothing is worked out before the first full sync (`synced`): half an account gives wrong numbers.

## Writing

`useActions()` gives these. Each is one transaction and rejects with a sentence to show.

```ts
logFoods(items: PickedItem[], when?: {date?, time?}): Promise<string[]>
updateEntry(id, {time?, date?, amount?, macros?}): Promise<boolean>   // false: the entry is gone
deleteEntry(id): Promise<DeletedEntry | null>                         // for restoreEntry (Undo)
restoreEntry(entry: DeletedEntry): Promise<void>
saveFood(food: FoodInput, id?): Promise<string>
archiveFood(id, archived = true): Promise<void>                       // "Delete" in the app
toggleFavorite(foodId): Promise<boolean>
saveRecipe({name, servings, items?}, id?): Promise<string>
archiveRecipe(id, archived = true): Promise<void>
setMeta(key, value): Promise<void>
setUnits({mass?, energy?}): Promise<void>                             // 'kg' | 'lb', 'kcal' | 'kj'
setDiaryHours({from, to}): Promise<void>
saveMeasurements(…), deleteMeasurement(id), restoreMeasurement(rows)  // a delete takes the day's duplicates too
setMetricVisible(…), setMetricPinned(…), setInsightsRange(range), setPhotoPoses(poses)
```

Pick with `pickFood(food, option, amount)`, `pickNewFood(foodInput, option, amount)` (Open Food Facts; logging saves it),
`pickRecipe(recipe, servings)` or `pickQuick(macros)`; they throw `AmountError` for 0 or less. Options come from the
shared `servingOptions(food.serving_unit, food.servings)`.

```ts
useLogBasket(): {items, totals, logging, add(item), replace(key, item), remove(key), clear(),
                 log(when?, extra?): Promise<string[]>}
useDiaryDate(): {date, isToday, setDate(date), goToToday(), logParams(time?)}
```

```ts
useEnergy(): {unit: 'kcal' | 'kJ', format(kcal): string, parse(text): Amount}  // format gives the number only
```

## Going places

```ts
router.push(routes.logFood(logParams('08:00'))); // also quickAdd(log?, entry?, picked?), barcode(log?), picked(log?)
router.push(routes.amount(of, log)); // {food, serving?, amount?} | {recipe, amount?} | {product} | {picked} | {entry}
router.push(routes.newFood({ barcode, name, found })); // editFood(id), newRecipe(), editRecipe(id)
useLogParams();
useAmountOf();
useEditedId(); // read them back
useNewFood()({ barcode, name }, (id) => …); // New Food, and the id once it's saved (src/foods/new-food.ts)
```

Pass `useLogParams()` along to the screens Log Food opens, and to `basket.log(…)` as it is: without a date it logs to
whatever day it is at that moment.

## Rules

- Every write to a synced table goes through `src/data/actions.ts` or `plan-actions.ts`, reading and writing with no `await` in between.
- `reference_foods`, `reference_stars` and `prefs` never sync, and a reset leaves them. INDB's foods never go in this repo.
- A new synced column is `.optional()` and nullable on the wire, and nullable here.
- What the app does by itself (setup opening, the first targets) waits for `useUpToDate()`: a sync that finished since it opened.
- The goal and program in use come from `plan.currentPlan(rows)`, never each on its own: two offline phones can disagree.
- An entry's name is looked up, but its numbers are its own.
