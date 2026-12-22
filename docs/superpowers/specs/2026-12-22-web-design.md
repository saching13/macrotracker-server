# Web app: the same design as the phone app (step 2 of 3)

Status: approved by the owner on 2026-12-22. Mockups: "MacroTracker web redesign" (private canvas, link in chat).

## Why

The Fitness phone app now follows Apple's Human Interface Guidelines (HIG), the one standard the owner chose for every
MacroTracker app (`2026-12-21-ios-native-ui-design.md`). The web app still has the old look: the Figtree font, black
pill buttons, uppercase headers and hand-drawn icons. Fitness on the web is also laid out differently from the phone, so
the same thing is found in different places.

## Goals

- The web app looks and is arranged like the phone app: same colors, text styles, grouped lists, names and places.
- It works well on a computer: a sidebar and room for wide content, not a phone page in the middle of a big window.
- Every feature and every link that works today still works.

## Not in this step

- New features, except the phone's body figures on Muscles. Photos and live workouts stay phone only.
- The database, sync, and how statistics are calculated. The API changes in three small ways only: the server's list of web
  addresses gains the new pages, so reloading one works; the statistics gain the number of days a muscle was trained, so
  Frequency means the same as on the phone; and the shared library can list only your own recipes, so the page knows which
  are shared however long the library is.
- The phone app. Its screens don't change.
- An offline or installable web app, and a dark mode switch (the app follows the system, the owner's choice).

This fails if a feature or link is lost, if logging food or a workout takes more clicks, or if it can't be used with a
keyboard alone.

## Constraints

- Free and self-hosted: no paid services, no fonts or scripts from other servers. The strict content security policy
  stays (`script-src` and `style-src` are `'self'`).
- Plain HTTP on a tailnet keeps working, so nothing that needs a secure context.
- Apple licenses SF Symbols and the San Francisco font only for its own platforms. Apple devices show San Francisco
  because it's their system font; others show their own system font. Icons are Google's Material Symbols (Apache 2.0),
  the set the phone app uses on Android, as SVG files in the repo.
- Current Safari, Chrome, Edge and Firefox. Reduce Transparency, more contrast, Reduce Motion, screen readers and
  browser text size all work.

## Approaches

| Approach                                      | Trade-off                                                                                                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Rebuild the look on this app (chosen)**  | Pages keep their data code, links and tests' intent. Real links, forms and keyboard use. Costs a second set of components to keep matched with the phone's. |
| B. Run the phone app's screens in the browser | One set of screens, but they rely on iPhone menus, toolbars and an on-device database. Much would be rewritten, and it would feel wrong on a computer.      |
| C. Change only colors, type and spacing       | The least work, but Fitness would still be arranged differently from the phone.                                                                             |

The owner chose A on 2026-12-22. To keep the two sets matched, colors, text styles and sizes come from the same
`packages/design-tokens` values, and parts have the same names as in `packages/native-ui`.

## Visual language

- **Type:** the system font, with the phone's text styles. On a phone, body text is 17 px. In the computer layout it's
  15 px with the other styles in proportion, as on a Mac. Sizes are in `rem`, so the browser's text size works.
- **Color:** the phone's palette from `apple.colors`. Blue is the only accent. Text and filled buttons in blue use the
  shades with 4.5:1 contrast. Macro and chart colors stay as data colors.
- **Lists:** inset grouped cards, hairline separators inset to the text, title case headers in gray. The corner radius is
  26 px on a phone and 16 px in the computer layout.
- **Buttons:** at most one filled button on a page. Other actions are bar buttons, menu items or rows.
- **Glass:** only the tab bar, the top bar and the sidebar, and solid when the reader asks for that. Sheets are solid.
- **Loading:** a gray spinner in the place of the content. The orb stays for the first load.

## Navigation

The web is two separate areas, like the two phone apps (the owner's choice, 2026-12-22). `/macro` holds only nutrition and
`/fitness` only fitness; neither lists the other's pages.

| Area       | Places                                | Name shown           |
| ---------- | ------------------------------------- | -------------------- |
| `/macro`   | Dashboard, Diary, Recipes, Weight     | MacroTracker         |
| `/fitness` | Workout, History, Exercises, Progress | MacroTracker Fitness |

- On a phone, an area's four places are its tab bar. On a computer (900 px and wider) they're a sidebar.
- At the top right of every page, at every size, is a round profile button with the account's initial (the owner's
  request). Its menu shows the name and email, then Settings and Sign Out. Settings has no other entry in the navigation.
- `/` opens `/macro`. The only link between the areas is a row in Settings: Open Fitness, or Open MacroTracker. Without
  fitness on the server, that row is hidden and `/fitness` says so, as now.
- One sign-in covers both. Signing in returns to the address that was asked for.
- Fitness has the phone app's four places instead of seven: Home and Routines become Workout, Workouts becomes History,
  and Measures moves under Progress.
- Until part 3 is merged, the Fitness area's bar and sidebar lead to the pages it has today.
- A page opened from another shows a back link with that page's name, and large titles shrink into the top bar on a phone.
- Every address that works today keeps working. A page that moved redirects, with its query and `#` part
  kept or translated (`/fitness/progress#calendar` opens the calendar). Nutrition's pages move: `/diary` to `/macro/diary`, and `/recipes`,
  `/weight` and `/settings` the same way. The API stays at `/macro/v1` and `/fitness/v1`.
- Between 600 and 900 px the phone layout is used with a centered column.
- In the computer layout, content is at most 1,000 px wide. Pages with a list and a detail (History, Exercises)
  show the two side by side from 1,200 px, up to 1,300 px wide.

## Pages

- **Dashboard:** today's calories and macros, weight and expenditure with the trend, this week's targets, and the weekly
  check-in. In the computer layout the cards sit in two columns.
- **Diary:** the day with arrows and a date menu, the totals, then a card per meal. Log Food is the one filled button. It
  opens a sheet with Search, Recipes and Quick Add. A food opens its amount in the same sheet.
- **Recipes:** your recipes, then the library with search. A library recipe opens its
  ingredients in a sheet. Your own show their totals, as now, with Share, Update Shared and Remove from Library in a menu.
- **Weight:** the trend chart, a row to log a weigh-in, and the last 60 days.
- **Fitness: Workout:** the next session with Start and Move, Log a Workout, then the routines in folders that open and
  close, as on the phone. The schedule opens from the session's menu. Start opens the workout editor, since the web has no
  live workout. It's named Log Workout when the next session isn't today's.
  - Clicking a routine opens its editor, as now. Routine and folder menus have the phone's items, with Move Up, Move Down
    and Move to Folder.
  - The schedule page keeps its list of moved sessions, with Undo, and moving any date to any other.
- **Fitness: History:** workouts by week, with the calendar from a button: the month, and the year heat map only the web has. Each opens its workout, with
  Edit, and Delete in a menu.
- **Fitness: Exercises:** search, a filter menu, your own exercises first; an exercise's records, best weight for
  each rep count, chart, strength level, pinned note, how-to and history. Your own can be made, edited, archived and
  restored, with an Archived filter.
- **Fitness: Progress:** the weekly chart and the last 7 days, then rows for Muscles, Statistics, Measurements and
  Reports, all-time totals and recent records. What only the web has stays: sets per muscle by week and the recovery list go to Muscles, under
  the phone's front and back figures (their shapes move to `packages/shared`, so both apps draw the same art);
  muscle distribution by its measures, main exercises, Eating on Training Days,
  the 7-day and lifetime figures, and the full trend chart (duration, volume, reps, workouts or sets, by week, month or
  year) go to Statistics. The yearly report keeps volume by month.
- **Editors** (workout, routine, schedule, gym): pages, not sheets, with Cancel and Save in the bar that stays in view.
  They're long, and a page can be reloaded and linked to. Leaving one with unsaved changes asks first.
  - The set table has the phone's columns and plain numbers. It keeps the web's separate RPE and RIR
    columns, so a set can hold either. Tab and Enter move to the next cell; Enter never saves the page.
- **Settings:** one page of grouped rows per area, at every size, as in the mockups. Units and switches change in place;
  rows with a chevron open their own page (`/macro/settings/devices`).
  - Both have the same Account section, since it's one account: password, signed-in devices, access tokens, connected
    apps, webhooks, people on this server (for an admin) and Sign Out.
  - `/macro/settings` adds nutrition's units: weight and energy.
  - `/fitness/settings` adds fitness's units (weight, distance, body size), workout defaults, gyms, modules, import and
    export. The two weight units stay separate, as they're stored today.
- **Sign in and sign up:** a grouped form with one filled button and password autofill as now, and the approval, invite
  and password reset pages the server sends, in the same style.
- **Confirmations:** deleting a workout, routine, folder, gym or custom exercise, revoking a token, disconnecting an app
  and signing out a device ask first in a small dialog, with the action named on its button. Deleting a diary entry or a
  weigh-in stays one click from its sheet or row, as now.

## Parts

In `apps/web/src/ui/`, named as in the kit: `Page`, `Section`, `ListRow`, `SwitchRow`, `FieldRow`, `PickerRow`,
`Segmented`, `Menu`, `Sheet`, `confirm`, `AppButton`, `Icon`, `Loading`, `ErrorText`, and the charts. They are plain HTML
controls underneath: a real `button`, `a`, `select`, `input` and `dialog`, so the keyboard and screen readers work.
`Menu` is the one hand-made control, with arrow keys, Escape and focus returned to its button. The only new dependency
is for tests: `@axe-core/playwright` (free), for the accessibility check.

`packages/design-tokens` writes the new values into `tokens.css`. The old ones, Figtree goes with part 1, since nothing uses it, and the rest go once
nothing uses them. The macro and chart colors stay.

## Order of work

Each is a PR to `integration`, and the app works after every one:

1. The parts, colors, type and icons; the two areas with their sidebar and tab bar, and the
   redirects to `/macro`; Settings; sign in and sign up. Other pages keep their
   layout and pick up the new colors and type.
2. Dashboard, Diary, Recipes and Weight.
3. Fitness: Workout, History, the workout and routine editors, the schedule and gyms, with the redirects.
4. Exercises, Progress and the pages under it, import and export. Remove the old styles and Figtree, update the docs.

## Done when

- The Playwright tests pass at phone and computer sizes, with what they check kept and only names and places changed, plus
  new tests for each redirect, keyboard use of `Menu` and `Sheet`, and unsaved changes.
- An automated accessibility check finds nothing serious on any page, in light and dark.
- Screenshots of every page are checked at 390, 768 and 1,440 px, light and dark, with more contrast, and at 200% text.
- Logging a food and logging a workout take no more clicks than today.
- `CLAUDE.md` says the web app follows the same design as the phone app, not DESIGN.md.

## Left to the builder

File layout, animations, which icon stands for what, and exact spacing in the computer layout.
