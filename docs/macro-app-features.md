# Every feature of the old MacroTracker app, and where it is now

The old app is the Flutter one (github.com/saching13/MacroTracker at `b0977e5`), the new one is `apps/mobile-macro`.
Made by going through the old app's screens and settings in its code, and looking each one up in the new app's code.

- **Dropped** or **changed**: decided in the design (`docs/superpowers/specs/2026-12-22-macrotracker-app-design.md`,
  called "spec" below) or in one of its plans.
- **Missing**: not in the new app, and no spec or plan says it should go. They're listed first.

## Missing, and nobody decided it

The first five change what someone can do. The rest is information or a shortcut.

| Old app                                                                                                       | New app                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Custom split of protein, carbs and fat, set or changed at any time** (Strategy › Your plan › Diet › Custom) | Only in first-time setup. Edit Program keeps a split that's there, but can't make one or change its numbers. Part 2's Decision 7 says new ones are made only in setup "as now", which isn't right: the old app's plan screen makes them too. |
| **Photos: zoom in, and swipe to the next one**                                                                | One photo at a time, without zoom.                                                                                                                                                                                                           |
| **Scan button in the food editor**, beside the barcode                                                        | The number is typed. Scanning first, then New Food, fills it in.                                                                                                                                                                             |
| **Open Food Facts while adding an ingredient** to a recipe                                                    | Only foods on the phone. The product has to be logged or saved from Log Food first.                                                                                                                                                          |
| **A food's serving with its weight**: "1 slice" and "30 g" in one step, which also offers all weight units    | Either a named serving without a weight, or a weight with named servings added below. The second gives the same choices, but the label's numbers have to be typed for the weight.                                                            |
| Food pictures: an emoji by the food's name, in the diary, lists and editor                                    | None. `foodEmoji` was ported to `packages/shared`, but no screen uses it.                                                                                                                                                                    |
| Protein, carbs and fat of each food in the diary's timeline                                                   | Calories only. The macros show after opening the food.                                                                                                                                                                                       |
| Each macro's share of a food's calories, on the food's page                                                   | Grams, and the share of the day's targets.                                                                                                                                                                                                   |
| Your recipes sorted by name or by newest                                                                      | One order.                                                                                                                                                                                                                                   |
| Filter field for your own recipes, foods and favorites                                                        | The search field finds them, but among all foods.                                                                                                                                                                                            |
| Save & Add in the food editor; Log Foods straight from a food's page while others are picked                  | Saving a new food opens its amount; from there it's logged or added.                                                                                                                                                                         |
| "Type at least 3 letters to search online"                                                                    | With fewer letters, online results are left out without a word.                                                                                                                                                                              |
| Insights: the usual daily swing around the weight trend, and how sure the expenditure is, as bands            | Lines only. Strategy says the expenditure's ± for today.                                                                                                                                                                                     |
| Insights: average expenditure over the range                                                                  | Per week only, in the summary of each week.                                                                                                                                                                                                  |
| Insights: average macros as shares of the calories                                                            | In grams, beside the target.                                                                                                                                                                                                                 |
| Measurements: change over about 30 days, and a small chart, in the list                                       | The change since the entry before. The chart is on the measurement's own page.                                                                                                                                                               |
| Measurements: a 6-month range                                                                                 | 30 Days, 90 Days, Year and All.                                                                                                                                                                                                              |
| "How to Measure": one page of advice for all measurements                                                     | Each measurement's page says where to measure it.                                                                                                                                                                                            |
| Photos: every measurement taken that day, under the photo                                                     | The weight trend and the waist.                                                                                                                                                                                                              |
| Before and after picture: light, dark or matching background                                                  | One look.                                                                                                                                                                                                                                    |
| Taking photos in Log Measurements, on the same page                                                           | Add Photo is a separate step, in the + menu on Body.                                                                                                                                                                                         |
| Weight: today's average when there's more than one weigh-in                                                   | Each weigh-in in the list, without their average.                                                                                                                                                                                            |
| Strategy: a link to Insights                                                                                  | Insights is on the Dashboard.                                                                                                                                                                                                                |

## Moving around

| Old app                                          | New app                                                                                   |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Tabs: Dashboard, Food Log, Strategy, More        | Dashboard, Diary, Strategy, Body, and the search button                                   |
| More tab                                         | Changed (spec): Settings, behind the person button on every tab                           |
| Center + button: search, scan, quick add, weight | Changed (spec): the search button has search, scan and Quick Add; Log Weight is + on Body |
| AI logging buttons ("not available yet")         | Dropped (spec)                                                                            |
| Light and dark, large text, screen reader        | Same, following the phone                                                                 |
| Tapping a reminder opens the right screen        | Same                                                                                      |

## Dashboard

| Old app                                   | New app                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Check-in card when it's due               | Weekly Check-In row                                                                              |
| The week's calories and macros as columns | Changed (spec): This Week, with a menu for calories, protein, carbs or fat, one at a time        |
| Consumed or Remaining for the week        | Changed (spec): left or eaten by tapping Today's number; the week shows eaten against the target |
| Tapping a day shows its numbers           | Same                                                                                             |
| Expenditure and weight trend, last 7 days | Trends                                                                                           |
| Days with food logged and with a weigh-in | Last 7 Days                                                                                      |
| Scale weight and pinned measurements      | Changed (part 3, Decision 4): on Body, pinned first                                              |
| Today's calories, protein, carbs and fat  | Today, with bars                                                                                 |

## Diary

| Old app                                       | New app                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Week of rings, swipe to change weeks          | Same                                                                                                   |
| Arrows to the day before and after            | Changed (spec): tap a day's ring, or the calendar menu: Today, Previous Week, Next Week, Choose a Date |
| Day's totals against the targets              | Same; rounding always adds up now                                                                      |
| Timeline by hour, + on each hour              | Same; Diary Hours sets the first and last one                                                          |
| Set Up Targets when there are none            | A row that leads to Strategy                                                                           |
| Edit an entry: amount, time, favorite, delete | Same; Edit Food or Edit Recipe is there too                                                            |
| Swipe to delete                               | Same, with Undo                                                                                        |
| Back to today on leaving the tab              | Same                                                                                                   |

## Logging food

| Old app                                   | New app                                                         |
| ----------------------------------------- | --------------------------------------------------------------- |
| Time to log at                            | At the top of Log Food                                          |
| Search on the phone, then Open Food Facts | Same order, synonyms, countries and corrected spelling          |
| Latest, with the last amount              | Recent                                                          |
| Favorites as tiles; tap adds, hold opens  | Favorites as a list; + adds, a tap opens                        |
| Library: recipes, foods, favorites        | Recipes, My Foods, Favorites                                    |
| Quick Add of calories or macros           | Same; empty calories come from the macros, and it says how many |
| Describe (AI placeholder)                 | Dropped (spec)                                                  |
| Basket: list, change, remove, log all     | Same, with the calories left after it; closing asks first       |
| Amount with keypad, fractions and units   | Same                                                            |
| Effect on the day's targets               | Same, as shares                                                 |
| Nutrition label                           | Same, with minerals and vitamins                                |
| Star on a food                            | Same                                                            |
| Barcode by camera or number               | Same                                                            |
| Product not found: make it                | Same, with the number filled in                                 |

## Foods and recipes

| Old app                                      | New app                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| Create a food in three steps                 | Changed (spec): one form                                                  |
| Nutrition for a serving, 100 g or 100 ml     | Any amount and unit; see the missing list for a serving with its weight   |
| Rest of the label                            | Same, with minerals and vitamins                                          |
| Warning when macros and calories don't match | Same                                                                      |
| Edit a food; past entries keep their numbers | Same; a food can also be deleted (hidden)                                 |
| Edit a USDA food                             | Changed: makes your own copy, the original stays                          |
| New recipe with ingredients and servings     | Same; recipes can also be edited and deleted                              |
| Shared library: browse, add, share, remove   | Same, with a search field; from the Recipes list                          |
| Open Food Facts countries                    | Settings › Food Regions                                                   |
| First start: preparing the USDA foods        | Changed: copied in the background; the search says so while it runs       |
| Indian recipes (INDB): switch and download   | Dropped (spec): Move From the Old App copies them if they're on the phone |

## Strategy

| Old app                                               | New app                                                                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Check-in: last week, partly logged days, new targets  | Same                                                                                                       |
| Check in early; next check-in's date; check-in day    | Same; the day is in Settings too                                                                           |
| Week of targets by day                                | Same                                                                                                       |
| Goal: lose, maintain or gain, target weight, pace     | Same; one question a screen                                                                                |
| Estimated finish and progress                         | On the goal: how much to go, and about when                                                                |
| Edit goal, new goal                                   | Goal menu                                                                                                  |
| Goal history: reopen, delete                          | Past Goals                                                                                                 |
| Program: coached, collaborative, manual               | Same                                                                                                       |
| Diet, protein, calorie floor, training                | Same                                                                                                       |
| More calories on some days                            | Same                                                                                                       |
| A day's calories and carbs by hand; use for every day | Same                                                                                                       |
| "Aligning your plan" wait                             | Dropped (spec)                                                                                             |
| "Your plan": profile, goal and diet in one form       | Changed (spec, part 2): Settings › Profile, Edit Goal and Edit Program; see the missing list for the split |
| Expenditure and trend weight                          | Estimate                                                                                                   |
| Partly logged days                                    | Same                                                                                                       |

## First-time setup

| Old app                                                                   | New app                                                        |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Welcome, Skip for Now                                                     | Same                                                           |
| Where the data lives: on this phone or a server                           | Dropped (spec): an account is required, so sign-in comes first |
| Units, sex, birth date, height, weight, activity, goal, pace, diet, split | Same, one question a screen                                    |

## Weight and body

| Old app                                           | New app                                                    |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Weight screen: log, trend chart, history, delete  | Body; a weigh-in can have any date, and deleting has Undo  |
| Log measurements, for any date                    | Same                                                       |
| Choose which measurements and photo poses to show | Settings › Measurements Shown and Photo Poses              |
| Pin up to three                                   | Same, on each measurement's page                           |
| A measurement's chart and entries                 | Same; editing opens that day                               |
| Waist to height, waist to hip                     | Same                                                       |
| Compare two dates, with presets                   | Compare, with the same presets and every measurement shown |
| Photos front, side and back                       | Same; also stored on the server and shared with Fitness    |
| Before and after, shared as a picture             | Same, also as a slider; weight and waist can be added      |

## Insights

| Old app                                       | New app           |
| --------------------------------------------- | ----------------- |
| 30 days, 90 days, year, all                   | Same              |
| Weight, expenditure and calorie target charts | Weight and Energy |
| Calories against the target, by closeness     | On Target         |
| Average eaten                                 | Average Macros    |
| Trend change                                  | Under Weight      |
| Weekly summaries                              | Weeks             |

## Settings and data

| Old app                                                     | New app                                                                                                        |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Units: weight and height, energy                            | Units                                                                                                          |
| Daily reminder and its time; weekly check-in                | Reminders; the check-in one now comes on the day itself                                                        |
| Import from MacroFactor or MyFitnessPal, with partial days  | Import History                                                                                                 |
| Use without a server                                        | Dropped (spec)                                                                                                 |
| Sign in, invitation link                                    | Same                                                                                                           |
| Combine this phone's data with the account's, or replace it | Dropped with use without a server: data always belongs to an account. Another account asks before replacing it |
| Last synced, waiting to upload, Sync Now                    | Settings › Server                                                                                              |
| Disconnect this phone                                       | Sign Out, and Change Server                                                                                    |
| Daily automatic backup; Files or Google Drive               | Dropped (spec): the server has the data                                                                        |
| Export to and import from a file, with a passphrase         | Backups, with the same file format, and Undo Last Import                                                       |
| Data and licenses                                           | About and Licenses                                                                                             |

## Apple Health and Health Connect

Being built separately, in part 4. When it's done, check these: sync on or off, import weight, send weight, send meals,
Sync Now, Review Permissions, and Get Health Connect on Android.

## Widget

| Old app                              | New app                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Android: today's calories and macros | Same numbers as the Diary, at any size; a new day shows after midnight without the app; signing out clears it |
| iPhone                               | The old app had none. A separate trial (part 4)                                                               |
