# MacroTracker app in React Native (step 3 of 3)

Status: draft, waiting for the owner's approval. Mockups: "MacroTracker phone app" (private canvas, link in chat).

## Why

The owner wants every MacroTracker app to follow one standard, Apple's Human Interface Guidelines, and to be written in
one language. Fitness and the web are done. This step rewrites the Flutter MacroTracker app
(github.com/saching13/MacroTracker) in React Native, as a second phone app beside Fitness.

## Goals

- Everything the owner uses in the current app, in the same design as Fitness, from the same kit (`packages/native-ui`).
- Usable daily from the first part. The current app keeps working, unchanged, until the owner switches.
- The same numbers as the current app: the same foods, totals, estimate and targets.
- Logging a food takes no more taps than today.

This fails if the two apps disagree about a day, if meals reach Apple Health twice, if photos are lost in the move, or
if putting the new server live stops the current app from syncing.

## Not in this step

- New features beyond the screens below. AI logging (it needs a paid service), micronutrient history, copying meals,
  fasting and TestFlight stay out.
- Merging the two sets of body measurements (this app's and Fitness's). They stay separate, as today.
- Any change to the Flutter app.

## Approaches

| Approach                                           | Trade-off                                                                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **A. Side by side, then switch (chosen by owner)** | A second icon that gets its data through the server. Used for real early, nothing at risk. Two apps share one account for a while. |
| B. Replace the old app in one update               | Reads the old database in place, no server needed. Not usable until everything is finished, and a mistake would hit the only copy. |
| C. Add nutrition to the Fitness app                | One icon. The owner chose separate areas on the web and hasn't asked for this.                                                     |

## What the owner needs to know first

1. **The live server still uses the old sync addresses** (`/v1/sync`, `/v1/library`). `integration` moved them to
   `/macro/v1/…`, so putting it live as it is would stop the current app from syncing. Part 1 starts by making the server answer both, and the old diary addresses (`/v1/…`) too. `integration` must not go live before that.
2. **A free Apple account allows three such apps on a phone, and SideStore is one of them.** The current app, this one
   and Fitness don't all fit beside SideStore. Either pause Fitness during the switch, or install all three from the Mac
   without SideStore. After the switch, there's room again.
3. **SideStore can't give an app access to Apple Health.** An app that uses Health has to be installed from the Mac.
   Everything else works either way. An app installed from the Mac with a free account stops opening after 7 days, until it's installed again; its data stays.

## Navigation

Four tabs and the system's search button, which iOS 26 draws as a separate circle. Older iOS and Android show it as a
fifth tab.

| Place     | Holds                                                                                   |
| --------- | --------------------------------------------------------------------------------------- |
| Dashboard | Today, this week, trends, the last 7 days; Insights                                     |
| Diary     | A day's food, with the week above it                                                    |
| Strategy  | Check-in, goal, daily targets, program, estimate                                        |
| Body      | Weight, measurements, photos, compare                                                   |
| Search    | Log Food, from anywhere, for the day shown in the Diary; other tabs always log to today |

- The current app's More tab goes away. Its settings are in **Settings**, behind the person button on every tab, as in
  Fitness; Weight and Body Metrics become the Body tab.
- The center + button goes away. Search and scan are one tap from every tab's search button, Quick Add is its first
  row, and logging weight is + on Body.
- Leaving the Diary returns it to today, as now, so food is never logged to an old day by accident.
- The app's address scheme is `mtmacro`, its id `com.macrotracker.macro`, its name MacroTracker. While both are
  installed, its icon has a blue background so they can be told apart.

## Screens

- **Dashboard:** a check-in row when one is due. Today: calories left with macros; tapping the number switches
  between left and eaten. This Week: calories a day against the target, with a menu for calories, protein, carbs or
  fat; tapping a bar shows that day. Trends: weight and expenditure for the last 7 days, and Insights. Last 7 Days:
  days with food logged and with a weigh-in.
- **Diary:** the week as rings that fill toward each day's target; swipe it to change weeks. Then the day's totals, and a timeline
  with a row per hour, 7 AM to 10 PM, as in the current app (the owner's choice, instead of grouping by meal). Every hour
  has a + that logs at that hour, and lists its foods with their times and the hour's calories. The current hour is
  marked and scrolled into view. Diary Hours, below the timeline and in Settings, changes the first and last hour; it's
  kept on the phone. Food outside those hours still shows: the day stretches to include it. The meal stored with each food still comes from
  its time, for the web and Apple Health, but this app doesn't show it. Tapping a food edits its time and amount;
  swiping deletes it. A date menu jumps to any day. Without targets, a row leads to Strategy.
- **Log Food:** full screen, with the time at the top. The search field has a barcode button beside it. Before typing: Quick Add,
  New Food or Recipe, then Recent, Favorites, Recipes or My Foods. The + on a row adds its usual amount; tapping the row opens the amount.
  Picked foods gather in a bar at the bottom with calories left after them, and Log Foods saves all of them at one time. Tapping the bar lists them, to change or
  remove. Closing with foods picked asks first (today they're dropped silently).
  - Typing shows foods on the phone first, then Open Food Facts, with today's rules for order, synonyms, typos and
    countries. A failed online search says why and offers Try Again.
  - Recipes has your own and, from a row, the server's shared library.
- **Amount:** one scrolling page: the number, unit choices, calories, the food's share of that day's targets, then every
  nutrient for that amount: the full label, minerals and vitamins, with the US daily value beside each. Nutrients the
  source doesn't list aren't shown. Tapping the number opens the keypad over the page, with fractions and Done; the
  page still scrolls behind it. Log Food and Add Another stay at the bottom in both states. Log Food finishes; Add
  Another goes back to the list.
- **Barcode:** the camera with Enter Number. A product that isn't found offers New Food with the number filled in, and
  the new food is then offered for logging. A product without a complete label says what's missing.
- **Food and recipe editors:** sheets with Cancel and Save. One form replaces the current three steps for a food.
  Recipes and your own foods can now be edited and deleted (today a recipe can't be). A deleted one is hidden, not erased, so past diary entries keep their name and numbers. Renaming a food renames it in the past too, as now.
- **Strategy:** the check-in card when it's due, the goal with a menu (Edit, New Goal), the week's targets as in the current
  app: a column per day with its calories above stacked protein, carbs and fat blocks, sized by their share of the calories. The blocks use soft tints of the macro
  colors, and today's the full colors. Then the program, then the estimate, partly logged days and past goals.
- **Goal, program and first-time setup:** the current steps, choices, limits and warnings, one question a screen, with the system's
  pickers and sliders. The artificial wait while "aligning your plan" goes away.
- **Check-In:** last week's figures, partly logged days to leave out (this updates the new targets at once), then the new targets
  beside the old. Accept, or Not Now.
- **Body:** the weight trend, Log Weight (for any date) and every weigh-in; measurements, pinned ones first; the
  latest photos, all photos and Compare. Measurements and photos work as in Fitness: same form, chart, grid,
  Side by Side and Slider. Compare also keeps today's date presets, and sharing the picture.
- **Insights:** 30 Days, 90 Days, Year or All: expenditure against eaten and target, calories within 10% or 25% of
  target, weight, average macros, and a summary per week. Touching a chart shows its values.
- **Settings:** account and sync, server, units, profile, check-in day, diary hours, food regions, which measurements and photo poses to show,
  Apple Health, reminders, Move From the Old App, import, backups, licenses. Every choice in the current app has a place, except as listed under
  "What changes".
- **Server** (Settings): the address, whether it's connected, the last sync, Sync Now, and Change Server. Changing it
  opens Sign In for the new address. If the account is the same one, such as the same server at a new address, what's on
  the phone stays, including changes that haven't synced. With another account, the app asks before replacing it, and says how many changes haven't synced. Cancel keeps the current server and session.
- **Sign in:** as in Fitness, with the server's address first, plus invitation links. A new account goes through setup after it.
- **Loading, empty and error states, text sizes, VoiceOver, contrast and dark mode** follow the Fitness design document.

## What changes from the current app

- **An account is required.** The current app also works with no server. This one works offline, but its data belongs
  to an account, as in Fitness.
- **Backups:** the server holds the data and its own backups, so automatic backups to Files or Google Drive go
  away. Export a File and Import a File stay, with the optional password and the current app's file format. Importing replaces the account's data everywhere, after a warning that says so. Files from before the current version (schema 11) are refused with the reason, as the current app does.
- **Indian recipes (INDB)** aren't in the app: they have no license, and its download is public. If they're
  switched on in the current app, Move From the Old App copies them from the phone. They and stars on USDA foods never sync, so Export a File includes them, for a new phone.
- **Known faults aren't copied.** Among them: changing an entry's time can round its amount; editing an amount uses the
  food's newer values; the same food twice in a recipe can't be saved; editing the profile resets the program; the diet choice is ignored in some
  programs. Where a fix would change targets or totals, the old and new results go to the owner first, since both apps share the targets.

## Data

- `packages/shared` already has the engine, units, diary rules and row shapes, checked against the current app's
  results. Goals, programs, insights, body measurement rules, food search rules and the two importers are ported there, pure, with fixtures
  made by the current app's own code.
- A new package, `packages/mobile-core`, takes what isn't about fitness from `apps/mobile`: sign-in, the sync engine, the
  database helpers. Fitness moves onto it first, with its tests unchanged. The new app is `apps/mobile-macro`.
- Rows are stored on the phone in the sync's own form (0/1 and JSON text), and changes go through sync, so the server needs no new addresses for goals, programs or measurements. The sync version stays 11, so the current app keeps syncing. The new columns, `archived` on foods and recipes and `nutrients` on foods, are optional; the current app ignores them and still lists what was deleted here.
- The USDA foods ship inside the app with the ids they have today, so entries match in both apps.
- **Minerals and vitamins** are new: the current app keeps only the label's six (fiber, saturated and trans fat,
  cholesterol, sodium, sugars). The USDA file is rebuilt from the same source with them, under the same ids. Open Food
  Facts gives them for products that list them. They're kept in a second optional column on foods, `nutrients`, which
  is optional like `archived`. A recipe adds up its ingredients. They're shown per food only: the
  diary doesn't total them.
- Foods from Open Food Facts are looked up from the phone, as now. It sends only the barcode or the search words, the
  country and the app's name.
- **Photos:** taken photos go to the owner's server and appear in Fitness too, as one set. Fitness's photo
  storage, upload rules and privacy rules are used as they are: location data is removed on the phone, and they never reach logs or
  assistants. In the current app they exist only on the phone and in no backup. Photo rows belong to Fitness's sync, so the new app runs a second, small sync for them, and the server learns to send only the photo rows. If the server has Fitness or photos turned off, they stay on the phone.

## Running both apps on one account

- **Targets:** the new app calculates nothing until its first full sync is done, so it can't replace targets with ones made from half the data.
  After that, both write the same ids and the newest wins.
- **Apple Health** is off in the new app until the switch, since both would send and import the same entries. Turning it on first asks to confirm that it's off in the current app.
- **Records the current app already sent:** iOS lets only the app that wrote a record change it. So the switch offers a clean start: the owner deletes the old app's records in the Health app (the screen shows where), and the new app sends the same entries again. Without that, old records stay as they are, only entries from then on are sent, and editing an older entry warns that Health won't change. Weights the old app wrote are never imported back.
- **Reminders** are off until turned on.
- **Restoring a backup in the current app** while it's signed in replaces the account's data, so the new app's as well. The move screen says so.

### The switch

Settings › Move From the Old App:

1. **The current app's folder:** with that app closed, the owner picks its folder in Files (On My iPhone › MacroTracker). The new app copies its
   database and reads the copy. Nothing in the folder changes, and doing it twice adds nothing twice.
2. **Check:** it compares the diary, foods, goals and weights with the account and lists what differs or hasn't synced.
3. **Phone-only data:** starred USDA foods and INDB, then the photos with their dates and poses.
4. Apple Health, then reminders, as above.

This works on iPhone only. Android keeps the old app's files private, so photos there have to be added again by hand.

The current app stays until the owner deletes it.

## Order of work

Each part is one or more PRs to `integration`, and works on its own:

1. **Diary.** The server answers the old addresses. `packages/mobile-core`, sign in, sync, tabs, Settings; Diary, Log
   Food, barcode, foods, recipes and the shared library. Move From the Old App, except photos and Health, so entries made with INDB foods have their names from the start. A plain Dashboard with today's totals.
2. **Plan.** Dashboard, weight, Strategy, goals, programs, check-in, first-time setup.
3. **Body.** Measurements, photos, compare, Insights, and moving the photos.
4. **The switch.** Apple Health and Health Connect, reminders, imports, backups, and the last steps of the move. The Android widget, and an iPhone
   one if a trial shows it works with a free account.

Part 1 starts with a short trial on the simulator and an iPhone: the system search button opening Log Food, the camera
reading a barcode, and reading the current app's folder from Files.

## Constraints

- Free only. No Apple Developer Program and no paid services.
- Everything that can runs in Docker; iOS builds and tests run on the Mac.
- `packages/native-ui` keeps no routes, data access or app-specific names.
- Push notifications aren't requested; reminders are made on the phone.

## Done when

- The ported rules give the same results as the current app on the fixtures, apart from the faults listed.
- Two-app tests pass: a client that behaves like the current app and the new app edit one account offline and end up the same, and the old addresses work.
- Unit tests and Maestro flows pass on the simulator: sign in, log by search, by barcode number and by Quick Add, edit, check in,
  weigh in, add a photo, move from the old app.
- Screenshots of every screen are checked in light and dark, at the largest text size, and with more contrast.
- A table in the docs lists every feature of the current app and where it is now, or why it went.
- The owner has used it for a week with matching days before the switch.

## Left to the builder

Component names, animations, symbols, libraries for the camera, Health and the widget, and Android fallbacks.
