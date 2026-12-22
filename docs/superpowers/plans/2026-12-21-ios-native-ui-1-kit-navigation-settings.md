# Native iOS UI, PR 1: Kit, Navigation and Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the risky native parts in a trial build, then ship the shared kit, the four native tabs, and Settings as a native sheet.

**Architecture:** `packages/native-ui` holds platform-neutral parts over Apple's controls (`expo-router/native-tabs`, native stacks, `@expo/ui/community/*`, `expo-symbols`). `apps/mobile` moves its existing screens into four tab stacks with shared routes, so URLs don't change. Settings, Profile and gyms become one modal stack. Workout, History, Exercises and Progress keep their current contents until PRs 2–4.

**Tech Stack:** Expo SDK 58, React Native 0.88.1, expo-router 58.0.34, `@expo/ui` 58.1.2, `expo-symbols` 58.0.5, Jest with React Native Testing Library 14, Maestro.

**Spec:** `docs/superpowers/specs/2026-12-21-ios-native-ui-design.md`

**Later plans:** PR 2 (Workout with routine folders, and the live workout), PR 3 (History, the routine editor, the schedule), PR 4 (Exercises, Progress, Muscles, the rest, cleanup). Each is written after the one before it merges, using what Task 1 finds.

## Global Constraints

- Free only: no Apple Developer Program, no paid services.
- Branch from `integration`, squash-merge PRs to `integration`, never to `main`. Push over SSH.
- `node` and `pnpm` run only in Docker, through `make` or `docker compose -p mt-test --env-file .env.test run --rm node …`. iOS builds and iOS Maestro run on the Mac.
- No package version published less than 7 days ago (`minimumReleaseAge`). Use `@expo/ui` 58.1.2, not 58.2.0.
- The web app doesn't change: `apps/web` has no diff and `make gen-tokens` leaves `apps/web/src/tokens.css` untouched.
- No changes to data, sync, the API or `packages/shared`.
- `packages/native-ui` has no routes, no data access, and nothing named after fitness. Screens don't check `Platform.OS`; the kit does.
- Android keeps working: `make mobile-export` passes.
- System blue is the only accent. Text and filled buttons in blue have at least 4.5:1 contrast. Tap areas are at least 44 points.
- Buttons and menu items use title case; section headers are title case, never uppercase.
- American English. Comments follow the surrounding style.

## Review Focus

1. Signing out while the Settings sheet is open: the sheet closes and sign-in shows, with no crash. (Task 5)
2. Opening `/settings`, `/gyms/new` or `/workouts/<id>` directly by link: the screen has a way back to the tabs. (Task 4)
3. A sync blocked by another account's data: the reset, with its count of unsynced changes, is still reachable. (Task 5)
4. The largest accessibility text size: Settings rows wrap instead of cutting off the value. (Task 3)
5. Changing the weight unit while a rounding step isn't in the new unit's list: the row shows the stored step and still opens. (Task 5)

## File Structure

| Path                                                                          | Responsibility                                                      |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `packages/design-tokens/src/apple.ts`                                         | Apple's values: system color hex, tint shades, text styles, metrics |
| `packages/native-ui/src/theme.tsx`                                            | `useAppTheme()`: system colors on iOS, hex on Android               |
| `packages/native-ui/src/{text,icon,list,button,controls,dialog,feedback}.tsx` | One group of parts each                                             |
| `packages/native-ui/src/navigation.tsx`                                       | Shared stack options and the native tab set                         |
| `apps/mobile/app/(tabs)/…`                                                    | Four tab stacks, with shared pushed routes                          |
| `apps/mobile/app/(settings)/…`                                                | The Settings modal stack                                            |
| `apps/mobile/src/settings/*`                                                  | Settings screens on the kit                                         |

---

### Task 1: Trial build (throwaway)

Answers three questions on the simulator before anything is built on them. Branch `spike/native-ui` from `feat/ios-native-ui`; never merged or pushed.

**Files:** anything on the spike branch. **Produces:** a "Trial results" section at the end of this plan, committed to `feat/ios-native-ui`.

- [ ] **Step 1:** Add `@expo/ui@58.1.2` and `expo-symbols@58.0.5` to `apps/mobile`. Replace the tabs layout with `NativeTabs` from `expo-router/native-tabs`, plus a `NativeTabs.BottomAccessory` showing a counter that updates every second. Add a `fullScreenModal` route holding the current `LiveScreen`.
- [ ] **Step 2:** Wrap one row in `MenuView` from `@expo/ui/community/menu` with a checked item, a disabled item and a destructive item. Put a `SegmentedControl` from `@expo/ui/community/segmented-control` on the same screen.
- [ ] **Step 3:** Sync to the Mac and build: `npx expo prebuild --platform ios --no-install --clean`, then `npx expo run:ios --configuration Release --device E6C496EB-23FB-428B-A0E5-74276F0ECF49` in the background. Stop the log stream once it prints "Logs for your project".
- [ ] **Step 4:** Check each, with a screenshot:

| Check                      | Passes when                                                                                                                    | If it fails                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Accessory                  | Counts for 2 minutes without flicker, in both `regular` and `inline` placements; a tap opens the modal                         | A plain React Native bar above the tabs on every version |
| Numeric entry in the modal | The decimal pad opens, "Skip"/"Finish" stay reachable, a dragged scroll dismisses the pad, and typed values save               | An `InputAccessoryView` with a Done button               |
| Menu                       | Opens in place from inside a `ScrollView`; checked, disabled and destructive items look right; the row has one VoiceOver label | `ActionSheetIOS` on iOS, the current sheet on Android    |
| Segmented                  | Fills the row width, follows dark mode, and Maestro can select a segment by its text                                           | The current segmented control, restyled                  |
| Tabs                       | Maestro can tap a tab by `testID`                                                                                              | Tap tabs by their label                                  |

- [ ] **Step 5:** Record the results and any fallback in this file. Later tasks use the fallback where a check failed. Commit `docs: native UI trial results`.

### Task 2: Tokens, the kit package and its theme

**Files:**

- Create: `packages/design-tokens/src/apple.ts`, `packages/native-ui/{package.json,tsconfig.json}`, `packages/native-ui/src/{index.ts,theme.tsx,text.tsx,icon.tsx}`, `apps/mobile/jest.resolver.js`
- Modify: `packages/design-tokens/src/index.ts` (re-export only), `apps/mobile/{package.json,metro.config.js,jest.config.js}`, `apps/mobile/src/settings/licenses.ts`, `pnpm-lock.yaml`
- Test: `packages/design-tokens/test/apple.test.ts`, `apps/mobile/__tests__/native-ui/theme.test.tsx`

**Interfaces:**

- Consumes: `useAccessibilitySetting` behavior from `apps/mobile/src/theme.ts`.
- Produces:

```ts
// @macrotracker/design-tokens
interface AppleColors {
  label;
  secondaryLabel;
  tertiaryLabel;
  separator;
  groupedBackground;
  secondaryGroupedBackground;
  fill;
  tint;
  tintText;
  tintFill;
  onTint;
  green;
  red;
  yellow: string; // all string
}
const apple: {
  colors: Record<ColorScheme, AppleColors>;
  text: Record<TextStyleName, { fontSize: number; lineHeight: number; fontWeight: Weight }>;
  metrics;
};
type TextStyleName = 'largeTitle' | 'title2' | 'headline' | 'body' | 'subheadline' | 'footnote' | 'caption';
// @macrotracker/native-ui
function useAppTheme(): {
  scheme: ColorScheme;
  colors: Record<keyof AppleColors, ColorValue>;
  hex: AppleColors;
};
function AppText(
  p: { variant?: TextStyleName; color?: keyof AppleColors; children: ReactNode } & TextProps,
): JSX.Element;
type IconName =
  | 'workout'
  | 'history'
  | 'exercises'
  | 'progress'
  | 'account'
  | 'add'
  | 'calendar'
  | 'filter'
  | 'more'
  | 'chevron'
  | 'check'
  | 'close'
  | 'trash'
  | 'trophy'
  | 'timer'
  | 'folder';
function Icon(p: { name: IconName; size?: number; color?: ColorValue }): JSX.Element;
```

Values:

| Token                 | Light                 | Dark                  |
| --------------------- | --------------------- | --------------------- |
| `tint`                | `#0088ff`             | `#0091ff`             |
| `tintText`            | `#0064c8`             | `#0091ff`             |
| `tintFill` / `onTint` | `#0071e3` / `#ffffff` | `#0071e3` / `#ffffff` |

Labels, fills, separators and backgrounds are the existing `colors` values. Text styles are Large Title 34/41 bold, Title 2 22/28 bold, Headline 17/22 semibold, Body 17/22, Subheadline 15/20, Footnote 13/18, Caption 12/16. Metrics: `listRadius` 26, `margin` 16, `rowHeight` 52, `minTouch` 44.

- [ ] **Step 1: Write the failing token tests.** `contrast(a, b)` is a WCAG helper in the test file.

```ts
it.each(['light', 'dark'] as const)('blue text and fills reach 4.5:1 in %s', (s) => {
  const c = apple.colors[s];
  expect(contrast(c.tintText, c.groupedBackground)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(c.tintText, c.secondaryGroupedBackground)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(c.onTint, c.tintFill)).toBeGreaterThanOrEqual(4.5);
});
it('leaves the web tokens alone', () => expect(toCss()).not.toContain('0088ff'));
```

- [ ] **Step 2:** Run `docker compose -p mt-test --env-file .env.test run --rm node pnpm --filter @macrotracker/design-tokens test:unit`. Expected: FAIL, `apple` is not exported.
- [ ] **Step 3:** Add `apple.ts` and its re-export. Run again. Expected: PASS, including the existing stale-`tokens.css` test.
- [ ] **Step 4: Create the package** with `exports: { ".": "./src/index.ts" }`, and its React, React Native and Expo packages as `devDependencies` at the mobile app's exact versions. Add it, `@expo/ui` 58.1.2 and `expo-symbols` 58.0.5 to `apps/mobile`. The app must load one copy of each native package: in `metro.config.js`, and in a new Jest `resolver`, resolve any bare import that comes from `packages/native-ui/` as if it came from `apps/mobile/`.
- [ ] **Step 5: Write the failing theme tests.**

```tsx
it('resolves react-native to the app’s copy', () => {
  expect(require('@macrotracker/native-ui').__reactNative).toBe(require('react-native'));
});
it('uses the system font and scales with Dynamic Type', async () => {
  await render(<AppText variant="headline">Push Day</AppText>);
  const t = screen.getByText('Push Day');
  expect(t).toHaveStyle({ fontSize: 17, lineHeight: 22, fontWeight: '600' });
  expect(StyleSheet.flatten(t.props.style).fontFamily).toBeUndefined();
  expect(t.props.allowFontScaling).not.toBe(false);
});
```

- [ ] **Step 6:** Implement `useAppTheme`, `AppText` and `Icon`. On iOS, colors are `PlatformColor` (`label`, `secondaryLabel`, `systemGroupedBackground`, `systemBlue` and so on), except `tintText`, `tintFill` and `onTint`, which use the hex values. `Icon` is `SymbolView` with an SF name and a Material fallback for each `IconName`; it is hidden from screen readers. `__reactNative` is a test-only export.
- [ ] **Step 7:** Add license entries for `@expo/ui` and `expo-symbols` if the coverage test in `__tests__/settings` fails.
- [ ] **Step 8:** Run `make typecheck`, `make lint`, `make test-unit` and `make mobile-export`. Expected: all pass. Commit `feat(native-ui): shared kit package with Apple tokens and theme`.

### Task 3: Kit parts

**Files:**

- Create: `packages/native-ui/src/{list,button,controls,dialog,feedback}.tsx`
- Modify: `packages/native-ui/src/index.ts`
- Test: `apps/mobile/__tests__/native-ui/{list,controls}.test.tsx`

**Interfaces:**

- Consumes: Task 2's theme, `AppText` and `Icon`.
- Produces:

```ts
function Page(p: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }): JSX.Element; // ScrollView, automatic insets, on-drag keyboard dismiss
function Section(p: { title?: string; footer?: string; children: ReactNode }): JSX.Element; // skips null children, draws separators
function ListRow(p: {
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  accessory?: ReactNode;
  tone?: 'default' | 'tint' | 'destructive';
  disabled?: boolean;
  testID?: string;
}): JSX.Element;
function SwitchRow(p: {
  title: string;
  subtitle?: string;
  value: boolean;
  onChange: (on: boolean) => void;
}): JSX.Element;
interface Choice<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}
function PickerRow<T extends string>(p: {
  title: string;
  value: T | null;
  valueLabel?: string;
  choices: readonly Choice<T>[];
  onChange: (v: T) => void;
  testID?: string;
}): JSX.Element;
function FieldRow(p: { title: string } & TextInputProps): JSX.Element;
interface MenuItem {
  key: string;
  title: string;
  icon?: IconName;
  destructive?: boolean;
  disabled?: boolean;
  checked?: boolean;
  section?: number;
  onPress: () => void;
}
function Menu(p: {
  items: readonly MenuItem[];
  accessibilityLabel: string;
  children: ReactNode;
}): JSX.Element;
function Segmented<T extends string>(p: {
  name: string;
  options: readonly Choice<T>[];
  value: T;
  onChange: (v: T) => void;
}): JSX.Element;
function AppButton(p: {
  title: string;
  onPress: () => void;
  kind?: 'prominent' | 'tinted' | 'plain';
  destructive?: boolean;
  disabled?: boolean;
  testID?: string;
}): JSX.Element;
function confirm(p: {
  title: string;
  message?: string;
  action: string;
  destructive?: boolean;
}): Promise<boolean>; // Alert.alert, resolves false on cancel or dismiss
function Loading(): JSX.Element;
```

- [ ] **Step 1: Write the failing tests:**

```tsx
it('reads a row as one element, and wraps at large text', async () => {
  await render(<ListRow title="Gyms and Plates" value="Home Gym" onPress={() => {}} />);
  expect(screen.getByRole('button', { name: 'Gyms and Plates: Home Gym' })).toBeTruthy();
  expect(screen.getByText('Home Gym').props.numberOfLines).toBeUndefined();
});
it('draws no separator for a skipped child', async () => {
  await render(
    <Section title="Account">
      {null}
      <ListRow title="A" />
      {false}
      <ListRow title="B" />
    </Section>,
  );
  expect(screen.getAllByTestId('separator')).toHaveLength(1);
  expect(screen.getByText('Account')).toBeTruthy(); // not uppercased
});
it('PickerRow checks the current choice and reports a new one', async () => {
  const onChange = jest.fn();
  await render(
    <PickerRow
      title="Weight"
      value="kg"
      choices={[
        { value: 'kg', label: 'kg' },
        { value: 'lb', label: 'lb' },
      ]}
      onChange={onChange}
    />,
  );
  const menu = screen.UNSAFE_getByType(MenuView);
  expect(menu.props.actions.map((a) => a.state)).toEqual(['on', 'off']);
  await act(() => menu.props.onPressAction({ nativeEvent: { event: 'lb' } }));
  expect(onChange).toHaveBeenCalledWith('lb');
});
it('confirm resolves false when dismissed', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, _b, o) => o?.onDismiss?.());
  await expect(confirm({ title: 'Sign Out?', action: 'Sign Out' })).resolves.toBe(false);
});
```

Also test: a `PickerRow` whose `value` isn't among `choices` shows `valueLabel` and checks nothing; a disabled `ListRow` doesn't fire `onPress`; `Menu` runs only the pressed item's `onPress`.

- [ ] **Step 2:** Run `docker compose -p mt-test --env-file .env.test run --rm node pnpm --filter @macrotracker/mobile exec jest native-ui`. Expected: FAIL, not exported.
- [ ] **Step 3:** Implement the parts. Pressed rows highlight with `fill`; `ListRow` stacks the value under the title when `useWindowDimensions().fontScale` is over 1.5.
- [ ] **Step 4:** Run again. Expected: PASS. Then `make typecheck` and `make lint`. Commit `feat(native-ui): lists, controls, menus and confirmations`.

### Task 4: Four native tabs with their own stacks

**Files:**

- Create: `packages/native-ui/src/navigation.tsx`; `apps/mobile/app/(tabs)/(workout,history,exercises,progress)/_layout.tsx`; `apps/mobile/src/navigation/settings-button.tsx`
- Move: `(tabs)/index.tsx` to `(tabs)/(workout)/`; `(tabs)/history.tsx` to `(history)/`; `exercises/index.tsx` to `(exercises)/exercises/`; `(tabs)/progress.tsx` to `(progress)/`; the other pushed routes to `(tabs)/(workout,history,exercises,progress)/`, so each opens in the current tab; `(tabs)/workout.tsx` to `app/workout.tsx`
- Modify: `app/_layout.tsx`, `app/(tabs)/_layout.tsx`, `src/ui.tsx` (`Screen`), `src/stack-page.tsx`, `src/history/ui/history-screen.tsx`, `src/workout/ui/{today-screen,live-screen}.tsx`
- Test: `apps/mobile/__tests__/navigation/routes.test.tsx`

**Interfaces:**

- Consumes: `Icon`, `useAppTheme`.
- Produces:

```ts
interface TabSpec {
  name: string;
  title: string;
  sf: { default: SFSymbol; selected: SFSymbol };
  md: AndroidSymbol;
  testID: string;
}
function AppTabs(p: { tabs: readonly TabSpec[]; accessory?: ReactNode }): JSX.Element;
function useStackOptions(): NativeStackNavigationOptions; // system header, tint, no custom back title, minimal back button
const largeTitle: NativeStackNavigationOptions; // for each tab's root screen
```

| Tab group     | Root URL     | Title     | testID          | SF Symbol                      |
| ------------- | ------------ | --------- | --------------- | ------------------------------ |
| `(workout)`   | `/`          | Workout   | `tab-workout`   | `dumbbell` / `dumbbell.fill`   |
| `(history)`   | `/history`   | History   | `tab-history`   | `clock` / `clock.fill`         |
| `(exercises)` | `/exercises` | Exercises | `tab-exercises` | `list.bullet`                  |
| `(progress)`  | `/progress`  | Progress  | `tab-progress`  | `chart.bar` / `chart.bar.fill` |

- [ ] **Step 1: Write the failing test** with `renderRouter` from `expo-router/testing-library` over the real `app` directory, mocking the session as signed in:

```tsx
it.each([
  '/',
  '/history',
  '/exercises',
  '/progress',
  '/workout',
  '/calendar',
  '/routines',
  '/schedule',
  '/statistics',
  '/report',
  '/measures',
  '/workouts/w1',
  '/exercises/e1',
  '/routines/new',
])('%s still opens', async (url) => {
  await renderRouter('./app', { initialUrl: url });
  expect(screen).toHavePathname(url);
  expect(screen.queryByText('Unmatched Route')).toBeNull();
});
it('a link to a workout has the tab root under it', async () => {
  await renderRouter('./app', { initialUrl: '/workouts/w1' });
  expect(router.canGoBack()).toBe(true);
});
```

- [ ] **Step 2:** Run it. Expected: FAIL (the back check, at least).
- [ ] **Step 3:** Build `AppTabs` and the four stacks. Set `unstable_settings.initialRouteName` per group to its root, so linked screens have a root under them.
- [ ] **Step 4:** Remove the hand-drawn titles and safe-area padding from `Screen`, `HistoryScreen` and `Page`. The native header supplies the large title; the calendar button moves into `Stack.Toolbar`. Scroll views use `contentInsetAdjustmentBehavior="automatic"`.
- [ ] **Step 5:** Make `/workout` a root `fullScreenModal` with a Minimize button that closes it. With no session and nothing just finished, it closes itself. The Workout tab's existing Resume card reopens it until PR 2 adds the accessory bar.
- [ ] **Step 6:** Add the `Settings` toolbar button (person icon, `accessibilityLabel="Settings"`) to each tab root, pushing `/settings`.
- [ ] **Step 7:** Run the new test, then `make typecheck`, `make lint`, `make test-unit`, `make mobile-export`. Expected: all pass, with existing screen tests changed only where a title moved to the header. Commit `feat(mobile): four native tabs with their own stacks`.

### Task 5: Settings as one native sheet

**Files:**

- Create: `apps/mobile/app/(settings)/{_layout,account,goal-weight}.tsx`; `apps/mobile/src/settings/{account-screen,goal-weight-screen}.tsx`
- Move: `app/settings.tsx`, `app/licenses.tsx`, `app/gyms/*` into `app/(settings)/`
- Delete: `app/(tabs)/profile.tsx`
- Modify: `src/settings/{settings-screen,more-sections,gyms-screen,gym-edit,licenses-screen}.tsx`, `src/sync/sync-status.tsx`
- Test: `apps/mobile/__tests__/settings/screens.test.tsx`, `apps/mobile/__tests__/sync/sync-status.test.tsx`

**Interfaces:**

- Consumes: every part from Task 3; `settingsWriter`, `weightUnitPatch`, `parseGoal`, `goalText`, `warmupPresetOf` from `src/settings/settings.ts`, unchanged.
- Produces: routes `/settings`, `/account`, `/goal-weight`, `/gyms`, `/gyms/[id]`, `/licenses`, in one modal stack with a Close button.

Settings, top to bottom:

| Section     | Rows                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (none)      | Email, with the sync status under it → Account                                                                                                                   |
| Units       | Weight, Distance, Measurements (`PickerRow`)                                                                                                                     |
| Workouts    | Default Rest, Warm-up, Round Targets To, Active Gym (`PickerRow`); Gyms and Plates; Goal Weight. Footer: "With a gym set, targets round to weights it can load." |
| Show in App | One `SwitchRow` per `FITNESS_MODULES` entry                                                                                                                      |
| Data        | Import, Export, with the current footer text                                                                                                                     |
| About       | Version, Commit when known, Licenses                                                                                                                             |

Account holds the email, server, sync status, last synced, waiting to send, refused changes, Sync Now, the other-account reset, and Sign Out. Sign Out confirms only when changes are waiting to send, naming how many. The reset keeps its current wording, inside `confirm`.

- [ ] **Step 1: Write the failing tests** (phone and provider mocks as in `__tests__/plan/screens.test.tsx`):
  - Picking `lb` in Weight writes `unit_weight: 'lb'`, and Round Targets To then shows a value in lb.
  - A stored step of 1.25 kg that isn't in the list shows "1.25 kg" and the menu still has every choice.
  - Turning off Progress Photos writes `modules.photos: false` and keeps the other modules.
  - Goal Weight with "abc" shows the parse error and writes nothing.
  - Sign Out with `pending: 3` asks "3 changes haven’t synced", and Cancel doesn't sign out; with `pending: 0` it signs out at once.
  - With `phase: 'blocked'` and `account_mismatch`, Account shows Reset, and confirming calls `resetLocal` once.
  - Signing out from Account leaves the sign-in screen as the only screen (`renderRouter`).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Build the screens. Keep testIDs `settings-email`, `settings-server`, `settings-sign-out`, `settings-version`, `settings-licenses`, `settings-import`, `settings-export`. Gyms, the gym editor and Licenses use the kit's lists; the gym editor gets Cancel and Save in its bar, and asks before discarding changes.
- [ ] **Step 4:** Run the tests, then `make typecheck`, `make lint`, `make test-unit`, `make mobile-export`. Expected: all pass. Commit `feat(mobile): Settings and account in one native sheet`.

### Task 6: Verify on the simulator, document, and open the PR

**Files:**

- Modify: `apps/mobile/.maestro/*.yaml`, `.maestro/common/back.yaml`, `CLAUDE.md`, `docs/fitness-mobile-plan.md`
- Create: `apps/mobile/.maestro/settings-sheet.yaml`

- [ ] **Step 1:** Update the flows: `tab-index` becomes `tab-workout`; Settings opens by its toolbar button; Weight changes through the menu; the offline flow reads sync status from Account. Finishing a workout returns to the Workout tab. `back.yaml` taps the system back button on iOS.
- [ ] **Step 2:** `settings-sheet.yaml`: open Settings, open Gyms and Plates, go back, close the sheet, and check the Workout tab shows.
- [ ] **Step 3:** Build on the Mac and run the suite with `make mobile-e2e-ios`. Expected: every iOS flow passes.
- [ ] **Step 4:** Take screenshots of the four tabs, Settings, Account and Gyms: light, dark, the largest accessibility text size (`xcrun simctl ui <id> content_size accessibility-extra-extra-extra-large`), and Increase Contrast (`xcrun simctl ui <id> increase_contrast enabled`). Check Reduce Transparency by hand in the simulator's Settings. Look at each one; fix cut-off or unreadable text.
- [ ] **Step 5:** Update `CLAUDE.md` with the HIG standard for mobile, `packages/native-ui` and its rules, and the web app keeping DESIGN.md until step 2. Update the Navigation and Design rows and the Settings notes in `docs/fitness-mobile-plan.md`.
- [ ] **Step 6:** Run `make lint`, `make typecheck`, `make test-unit`, `make mobile-export`. Confirm `git diff origin/integration --stat -- apps/web packages/shared apps/api` is empty. Commit `docs: native iOS design`.
- [ ] **Step 7:** Review the branch, fix what it finds, push over SSH, open the PR to `integration` with before and after screenshots, wait for CI, squash-merge.

## Trial results

Release build on the iPhone 18 Pro simulator, iOS 27.0, 2026-12-21. Everything passed; no fallback is needed.

| Check                      | Result                                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accessory                  | Counted for 125 seconds in each of `regular` and `inline` with no flicker (measured on recordings). A tap opens the modal in both.                                                              |
| Numeric entry in the modal | Typed values save, a dragged scroll ends editing, Finish and Skip stay reachable. iOS adds its own Done button. The simulator uses the Mac's keyboard, so the on-screen pad itself wasn't seen. |
| Menu                       | Opens in place inside a `ScrollView`; checked, disabled and destructive items look right; the row reads as one element.                                                                         |
| Segmented                  | Fills the width, follows dark mode, and Maestro selects a segment by its text.                                                                                                                  |
| Tabs                       | Maestro taps a tab by `testID`.                                                                                                                                                                 |

For later tasks:

- While scrolling has shrunk the tab bar, the other tabs aren't on screen. Maestro flows scroll up before changing tabs.
- The accessory needs label colors that follow dark mode (the trial's fixed black didn't).
- On this SDK a header gets the system's Liquid Glass bar only if nothing sets its background, so stacks leave `headerStyle` alone on iOS.
