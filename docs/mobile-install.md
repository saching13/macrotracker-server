# Installing the fitness app

The fitness app (`apps/mobile`) isn't in an app store. You build it yourself and install it on your own phones:
Android builds run in Docker on any Linux machine, and iOS builds run on a Mac with Xcode. Nothing here needs a paid
service. The plan behind it is in `docs/fitness-mobile-plan.md`.

There are three kinds of build:

| Build                         | Command                   | For                                                                        |
| ----------------------------- | ------------------------- | -------------------------------------------------------------------------- |
| Release, signed with your key | `make mobile-apk`         | Your phones. Updates install over it and keep your data                    |
| Release, debug-signed         | `make mobile-apk-preview` | Trying a release build, and the Maestro flows. Never hand it out           |
| Development build             | `make mobile-apk-dev`     | Working on the app: it loads the JavaScript from Metro (`make mobile-dev`) |

A release build carries its JavaScript as Hermes bytecode, so it runs without Metro or this machine.

## Before you start: reach the server from the phone

The phone talks only to the API, at the server URL you type when signing in. By default the API listens on
`127.0.0.1:8080`, which a phone can't reach. Pick one of these:

- **Tailscale with HTTPS (recommended):** `tailscale serve --bg --https=443 http://127.0.0.1:8080`, then
  `PUBLIC_URL=https://<machine>.<tailnet>.ts.net` and `TRUST_PROXY=true` in `.env`, and `make up`. The server URL is
  `https://<machine>.<tailnet>.ts.net`.
- **Tailscale with plain HTTP:** `API_BIND=<the machine's 100.x address>` in `.env`, and `make up`. The server URL is
  `http://100.x.y.z:8080`. WireGuard already encrypts the hop, and both platforms allow plain HTTP to tailnet
  addresses and `*.ts.net` names (see Troubleshooting for other hostnames).
- **A public hostname** behind a Cloudflare Tunnel (README, "Behind a Cloudflare Tunnel"): `https://health.example.com`.

The phone needs Tailscale running (the Tailscale app, signed in to the same tailnet) for the first two.

## Android

### One-time: make a signing key

Android only installs an update over an app signed with the same key, so make one key and keep it, with a backup,
outside the repo. If you lose it, the next install needs an uninstall, and an uninstall deletes anything on that phone
that hasn't synced yet. The JDK in Docker can make it:

```bash
mkdir -p ~/keys
docker run --rm -it -v ~/keys:/keys eclipse-temurin:17-jdk \
  keytool -genkeypair -v -keystore /keys/mt-release.jks -alias mt -keyalg RSA -keysize 4096 -validity 10000
```

It asks for a password. The keystore is PKCS12 (keytool's default), where the key has the same password, so
`MT_KEYSTORE_PASSWORD` and `MT_KEY_PASSWORD` below are the same value.

### Build

```bash
MT_KEYSTORE=~/keys/mt-release.jks MT_KEY_ALIAS=mt \
MT_KEYSTORE_PASSWORD='…' MT_KEY_PASSWORD='…' make mobile-apk
```

The first run builds the `mobile-android` image (JDK 17 and the Android SDK) and fills the `mt-gradle` cache volume,
which takes a while; later builds are much faster. The keystore is mounted read-only, and the passwords reach Gradle
through environment variables, never on a command line. The APK lands in
`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`.

What the build does:

- `expo prebuild --clean` regenerates `apps/mobile/android/` from `app.config.ts` (it isn't committed).
- **Version and build number:** the version (`0.1.0`) is set in `app.config.ts`; bump it for a release you want to
  tell apart. The build number (`versionCode`) is the commit count of `HEAD` (`git rev-list --count HEAD`), so it goes
  up with every commit on `main`. Settings › About shows both, and the commit.
- **Release builds come from `main`:** a branch's commit count can be higher than the next `main` build's, and a phone
  won't install a lower build number over a higher one. So `make mobile-apk` stops when `HEAD` isn't contained in
  `origin/main` or `main`. To build a branch anyway, either set the number yourself, higher than any build already on
  your phones (`MT_BUILD_NUMBER=1000 make mobile-apk …`; it must be a whole number up to 2100000000, and every later
  build needs a higher one), or accept the commit count with `MT_ALLOW_BRANCH_BUILD=1 make mobile-apk …`.
  `make mobile-apk-preview`, `make mobile-apk-dev` and `make mobile-ios` aren't checked; `MT_BUILD_NUMBER` works for
  all of them.
- **Release settings:** Expo's template defaults: Hermes, R8 shrinking of the Java and Kotlin code with the template's
  keep rules, and all four ABIs (phones and emulators). Plain HTTP stays allowed (`usesCleartextTraffic`), because the
  server URL is typed at sign-in and may be a tailnet address.
- **Icon:** original placeholder art (`apps/mobile/assets/icon.png` and the adaptive icon's foreground, made by
  `apps/mobile/scripts/gen-icons.py`). There's no custom splash image: the launch screen is plain (Android 12 and later
  show the icon), then the app's loading orb.

### Install

**With adb over USB.** Turn on Developer options and USB debugging on the phone (Settings › About phone, tap Build
number seven times; then Settings › System › Developer options), plug it in, and accept the prompt. Then:

```bash
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

No adb on the host? The build image has it:

```bash
docker run --rm --privileged -v /dev/bus/usb:/dev/bus/usb -v "$PWD":/work macrotracker/mobile-android \
  adb install -r /work/apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

**With adb over Wi-Fi** (Android 11 and later): Developer options › Wireless debugging › Pair device with pairing
code, then `adb pair <ip>:<pairing port>` and `adb connect <ip>:<port>`, and `adb install -r …` as above. From Docker,
add `--network host` to the command.

**By sideloading.** Copy the APK to the phone (a file share, Syncthing, a USB cable), open it in Files, and allow
"Install unknown apps" for that app when asked.

### Update

Build again with the same keystore and install over the old app (`adb install -r`, or open the new APK). Your data
stays. Android refuses a lower build number (`INSTALL_FAILED_VERSION_DOWNGRADE`): build from a newer commit, or set
`MT_BUILD_NUMBER` higher.

## iOS

iOS builds need a Mac with Xcode, so they run on the host instead of in Docker.

### One-time setup on the Mac

1. Install Xcode from the App Store, open it once to install its components, and add your Apple ID under Xcode ›
   Settings › Accounts.
2. Install Node and pnpm (`corepack enable`), clone the repo, and run `pnpm install` at its root.
3. On the iPhone, turn on Developer Mode (Settings › Privacy & Security › Developer Mode; the phone restarts), then
   connect it to the Mac with a cable and tap Trust.

### Build and install

```bash
make mobile-ios
```

It runs `expo prebuild --platform ios --no-install --clean`, which regenerates `apps/mobile/ios/` from
`app.config.ts` (so the build number reaches `Info.plist` every time), then
`expo run:ios --configuration Release --device`, which asks which connected iPhone to use, builds a Release app (the
JavaScript bundled in) and installs it. The build number is the commit count, as on Android (`MT_BUILD_NUMBER=…`
sets it).

The first build may stop at signing. Open `apps/mobile/ios/*.xcworkspace` in Xcode, pick the app target › Signing &
Capabilities, turn on "Automatically manage signing", choose your team (your Apple ID), and build again from Xcode
(Product › Run, with the Release scheme) or with `cd apps/mobile && npx expo run:ios --configuration Release --device`.
`make mobile-ios` regenerates `ios/` and forgets the team picked in Xcode; to keep it across `make mobile-ios`
runs, set `ios.appleTeamId` in `app.config.ts` on your Mac (the team id is under Xcode › Settings › Accounts). On the phone, the first launch says "Untrusted Developer": allow it under Settings › General › VPN & Device
Management.

### Free Apple ID or paid account

- **Free Apple ID:** enough for everything here. The app's provisioning lasts **7 days**; after that it won't open
  until you run `make mobile-ios` again (your data stays). A free account can have at most three such apps on a phone.
- **Paid Apple Developer Program ($99/year):** provisioning lasts a year, and you can archive in Xcode for TestFlight
  or ad hoc installs on other people's phones. Nothing in the app needs it.

### Update

Run `make mobile-ios` again with the phone connected. The data stays.

### The MacroTracker app, with Apple Health

Apple gives Health only to an app signed by Xcode, which a free Apple ID can do. The copy from SideStore can't have it;
everything else works there.

With the Mac set up as above and the iPhone connected:

```bash
make macro-ios
```

It is `make mobile-ios` for `apps/mobile-macro`, with `MT_HEALTH=1`, which adds the Health permission to the build.
Signing works as above, in `apps/mobile-macro/ios`.

- **It is a second app.** SideStore adds to the id of what it installs, so the iPhone keeps both, each with its own data.
  It also counts toward a free account's three apps, and stops opening after 7 days until it's installed again.
- **Its data comes from your server.** Before you sign in to it, open the copy from SideStore, wait until Settings says
  "Synced just now", and check under Body that all photos have uploaded. Delete that copy only after you've seen
  everything in the new one.
- **Turn Health off in the old app first**, or your food is in Health twice. Then: Settings › Apple Health.

## First run

1. Open the app. The sign-in screen asks for the **server URL**, your **email** and **password** (the same account as
   MacroTracker and the web app; an admin invites you, or anyone can sign up on the web with `SIGNUP=open`).
2. Type the server URL as in "Before you start", for example `100.64.0.7:8080` (the app adds `http://`) or
   `https://box.tailnet.ts.net`. A trailing `/fitness` or `/v1` is dropped.
3. After signing in, the first sync downloads the exercise catalog and your routines, workouts and settings. Settings ›
   Account shows its state; everything works offline from then on and syncs when the server is reachable.

Settings (the person button on every tab) has units, defaults, modules, the account (server, email, sign out), sync, import and
export (they open the web app on the same server), and About (version, build, licenses).

## Development builds

For working on the app: install a development build once, then Metro serves the JavaScript.

```bash
make mobile-apk-dev    # Android, in Docker
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
make mobile-dev        # Metro on :8081, advertised on this machine's tailnet (or LAN) address
```

On iOS, `cd apps/mobile && npx expo run:ios --device` on the Mac builds and installs the development build.

**Rebuild and reinstall the development build whenever native code changes:** a new Expo module or native dependency
in `apps/mobile/package.json`, or a change to `app.config.ts` (permissions, plugins, the plain-HTTP settings). A
development build that's behind shows a red screen like "Cannot find native module 'ExpoImagePicker'". JavaScript
changes never need a rebuild. A development build and a release build share the app id, so installing one replaces the
other; Android also needs an uninstall between differently signed builds (see Troubleshooting).

## Troubleshooting

**"Network request failed" or "Could not reach the server" at sign-in.**

- Try the server URL in the phone's browser (`…/healthz`). If that fails too, it's the network: is Tailscale on, and
  does `API_BIND` publish the API where the phone can reach it?
- **iOS "App Transport Security policy requires the use of a secure connection":** the build didn't come from this
  repo's `app.config.ts` (`NSAllowsArbitraryLoads`). Rebuild with `make mobile-ios`, which regenerates `ios/`.
- **Android "CLEARTEXT communication not permitted":** the build didn't come from this repo's `app.config.ts`
  (`usesCleartextTraffic`). Rebuild with `make mobile-apk`, which regenerates `android/`.

**The development build can't load the JavaScript (Metro).**

- `make mobile-dev` prints the address it advertises. The phone must reach that address on port 8081: set
  `MOBILE_HOST=<an address the phone can reach>` if the printed one is wrong, and check the host firewall.
- Over USB on Android, `adb reverse tcp:8081 tcp:8081` and `MOBILE_HOST=127.0.0.1` avoid the network entirely.
- In the development build's launcher, enter `http://<host>:8081` by hand if the server isn't listed.

**`INSTALL_FAILED_UPDATE_INCOMPATIBLE` (signatures don't match).** The installed app was signed with another key (a
preview or development build, or a lost keystore). Sync first (Profile › Sync says "Up to date"), then
`adb uninstall com.macrotracker.fitness` and install again. Uninstalling deletes anything not yet synced.

**iOS: the app stopped opening after a week.** The free Apple ID's 7-day provisioning ran out; run `make mobile-ios`
again.

**iOS: "the bundle identifier is not available".** Free accounts register the app id to one team. Change
`ios.bundleIdentifier` in `apps/mobile/app.config.ts` on your Mac (for example add your initials) and build again.

## End-to-end tests

The Maestro flows in `apps/mobile/.maestro/` drive the real app on a phone, emulator or simulator:

| Flow                    | Checks                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `sign-in`               | Seeds the account through the API (`common/seed.js`), signs in from a clean install, syncs |
| `schedule-move`         | Moves today's scheduled session to tomorrow and back                                       |
| `start-routine`         | Starts a routine, logs two sets, finishes                                                  |
| `kill-relaunch`         | The app killed mid-workout opens again on the workout                                      |
| `routine-folder`        | Makes a folder, moves the routine into it, deletes the folder                              |
| `routine-edit`          | Changes a routine's reps in its editor; closing with a change asks first                   |
| `edit-past-workout`     | Renames a finished workout from History (a new title each run)                             |
| `history-delete`        | Swipes a workout in History to delete it                                                   |
| `custom-exercise`       | Makes an exercise, finds it by searching, archives and restores it                         |
| `measures-entry`        | Adds a body-fat measurement                                                                |
| `settings-units`        | Switches weight to lb and back; About and Licenses                                         |
| `offline-kill-relaunch` | A session in airplane mode with the app killed mid-way; syncs once back online (Android)   |
| `photo-add`             | Adds a progress photo; tagged `pending` and skipped until checked on a device              |

On Android, Maestro and adb run in Docker (`docker/maestro`: Java, Maestro 2.13.0 and platform-tools, both downloads
pinned and checksummed), so nothing is installed on the host. iOS needs the simulator, which only runs on a Mac with
Xcode: `make mobile-e2e-ios` there is the one exception (below).

Every run needs:

1. **A release build on the device**, from `make mobile-apk-preview`. Development builds open their launcher first,
   which the flows don't expect. `make mobile-e2e` installs it for you with
   `MT_E2E_APK=android/app/build/outputs/apk/release/app-release.apk` (the path is relative to `apps/mobile`), and
   stops with a hint if the app isn't on the device.
2. **A throwaway account** on a server the device can reach, used for nothing else: the flows replace its
   "Maestro Push" routine, schedule and schedule moves, reset its units and add workouts and measurements. Its
   password reaches the container by name (`docker run -e MT_E2E_PASSWORD`, no value) and Maestro as an environment
   variable (`MAESTRO_MT_PASSWORD`), so it isn't on any command line in `ps`; it does show in Maestro's logs and debug
   output, where the sign-in flow types it. Never use a real account's password here.

Maestro's reports, screenshots and logs land in `apps/mobile/.maestro-out/` (gitignored, owned by you), under
`.maestro/tests/`. adb's key is kept there too (`.android/`), so a phone asks to allow USB debugging from this
machine only once.

### Android, in Docker

The container uses the host's network, so `MT_E2E_SERVER` is whatever this machine uses to reach the server. A server
on this machine's loopback (a local `make up`: `http://127.0.0.1:8080`) is forwarded to the device with `adb reverse`,
so the app reaches it at the same URL; otherwise the device needs its own route there (the tailnet, for example).
`adb reverse` runs over adb, which airplane mode doesn't cut, so with a loopback server `make mobile-e2e` skips the
`android-only` flow (`offline-kill-relaunch`) with a warning: it could only pass without testing anything offline. To
run it, use a server address the device reaches over its own network (the server's tailnet or LAN address, with
`API_BIND` set so it listens there).

**No adb server on the host.** The container uses the host's network and runs its own adb server on
`127.0.0.1:5037`, the only port Maestro 2.13.0 looks for one on, so it can't sit on a private port. If something
already listens there (the SDK's `adb`, Android Studio), `make mobile-e2e` and `make mobile-adb-pair` stop before
running any adb command, rather than use or replace that server: `adb kill-server` (or quit Android Studio) first.

**A phone on USB (Linux).** Turn on USB debugging (see "Install") and plug the phone in. The container is privileged
with `/dev/bus/usb` mounted, and only one adb server can own a USB device, so one on another port (a host
`ANDROID_ADB_SERVER_PORT`, Android Studio's own) hides the phone: stop it too.

```bash
MT_E2E_SERVER=http://100.64.0.7:8080 MT_E2E_EMAIL=e2e@example.com MT_E2E_PASSWORD='…' make mobile-e2e
```

The first run on a phone shows "Allow USB debugging?": accept it (and "Always allow from this computer"), then run
again if it timed out.

**A phone over Wi-Fi, or an emulator on another machine.** Set `ADB_CONNECT=host:port` and the container runs
`adb connect` to it, without privileges. For wireless debugging (Android 11 and later), pair once with
`make mobile-adb-pair`, which runs `adb pair` in the container as you and keeps the key the phone now trusts in
`apps/mobile/.maestro-out/.android` (it creates the directory and builds the image first):

```bash
make mobile-adb-pair PAIR=192.168.1.20:37099   # Developer options › Wireless debugging › Pair device with pairing code; type the code
ADB_CONNECT=192.168.1.20:41817 MT_E2E_SERVER=… MT_E2E_EMAIL=… MT_E2E_PASSWORD='…' make mobile-e2e
```

The port to connect to is the one on the Wireless debugging screen, not the pairing port, and it changes whenever
wireless debugging restarts.

**An emulator in Docker, no phone.** `make mobile-emulator` starts a headless Android 15 emulator
(`docker/mobile-emulator`) in the background. It needs KVM, so a Linux host with virtualization on (`/dev/kvm`);
without it the emulator is far too slow, and the target stops with a message. The emulator uses the host's network,
with its adb port on `127.0.0.1:5555` only, and keeps its disk (and the installed app) in the `mt-avd` volume. It has no
hardware keyboard, so the on-screen one shows as on a phone: Maestro's `hideKeyboard` is a Back press on Android, which
would leave the screen if no keyboard were up (`make mobile-e2e` also turns on the on-screen keyboard for any other
emulator). The emulator and its Android 15 image are pinned revisions, checksummed (`docker/mobile-emulator`).
`make mobile-emulator` again while it runs does nothing; after a crash or a killed container it clears the stale locks
and starts over.

```bash
make mobile-emulator              # boots in a minute or two: make mobile-emulator-logs
make mobile-apk-preview
ADB_CONNECT=emulator MT_E2E_APK=android/app/build/outputs/apk/release/app-release.apk \
  MT_E2E_SERVER=http://127.0.0.1:8080 MT_E2E_EMAIL=e2e@example.com MT_E2E_PASSWORD='…' make mobile-e2e
make mobile-emulator-stop
```

With several devices attached, pick one by its adb serial: `MT_E2E_DEVICE=emulator-5554`. `ADB_WAIT=60` waits longer
for a device to appear (the default is 20 seconds, 60 for the emulator). With no device, `make mobile-e2e` stops with
what it found and what to check.

USB passthrough needs a Linux host. On a Mac, Docker can't reach USB devices; use `ADB_CONNECT` (Docker Desktop with
host networking turned on) or the iOS flows below.

**The MacroTracker app** has the same with `make macro-e2e`; `MT_E2E_APK` is then relative to `apps/mobile-macro`, and
its reports land in `apps/mobile-macro/.maestro-out/`. `FLOWS` picks flows, run in that order and all of them even when
one fails:

```bash
make macro-apk-preview
ADB_CONNECT=emulator MT_E2E_APK=android/app/build/outputs/apk/release/app-release.apk FLOWS="sign-in weigh-in" \
  MT_E2E_SERVER=http://127.0.0.1:8080 MT_E2E_EMAIL=e2e@example.com MT_E2E_PASSWORD='…' make macro-e2e
```

Check Health Connect and the Home Screen widget by hand, in a release build: its shortened class names and the
permission sheet have both broken Health Connect in ways the unit tests can't see. `photo-compare` allows every
permission, so revoke Health Connect's first (`adb shell pm revoke`).

### iOS, on the Mac

Maestro drives the iOS simulator through Xcode's tools, so like `make mobile-ios` this runs on the Mac host, with
Maestro installed there: `curl -fsSL https://get.maestro.mobile.dev | bash` (it needs Java 17 or later; the flows
use `setAirplaneMode`, `addMedia` and `runScript`, so a current 2.x). Put a Release build on a booted simulator
(`cd apps/mobile && npx expo prebuild --platform ios --no-install --clean && npx expo run:ios --configuration Release`),
then:

```bash
MT_E2E_SERVER=http://100.64.0.7:8080 MT_E2E_EMAIL=e2e@example.com MT_E2E_PASSWORD='…' make mobile-e2e-ios
```

Maestro can't switch airplane mode on iOS, so the `android-only` flows never run there. On Linux, `make mobile-e2e-ios`
stops and points to `make mobile-e2e`. Its reports go to `~/.maestro/tests/` on the Mac.

### The MacroTracker app

`apps/mobile-macro/.maestro/` has that app's flows, run the same way on the Mac with `make macro-e2e-ios`, a Release
build of it on the booted simulator, and the same `MT_E2E_*` variables (`MT_E2E_DEVICE=<udid>` picks one of several
booted simulators). There is no Android run yet. The flows delete everything in the account's diary for today and add a
food, "Maestro Oat Bar", so the same rule holds: a throwaway account only. Signing in from a clean install also clears
the simulator's whole keychain, which signs Fitness out on it.

| Flow            | Checks                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------ |
| `sign-in`       | Seeds the account through the API (`common/seed.js`), signs in from a clean install, syncs |
| `log-search`    | Finds a USDA food by searching and logs 150 g of it with the keypad                        |
| `log-barcode`   | Logs a food by typing its barcode number                                                   |
| `measurements`  | Logs a waist and opens its chart                                                           |
| `insights`      | Opens Insights and goes through its ranges                                                 |
| `photo-compare` | Adds two photos from the library, sees them upload, and compares them                      |
| `quick-add`     | Logs calories without a food                                                               |
| `edit-entry`    | Changes the amount of a food in the Diary                                                  |
| `delete-entry`  | Swipes to delete, Undo, and deletes again                                                  |
| `change-server` | Change Server with a wrong password, then the right one; the diary stays                   |

### Order and extra passes

The flows in `config.yaml`'s `flowsOrder` run first, in that order, and stop at the first failure. That list holds
only flows that run on every platform: Maestro filters flows by tag before it orders them, and an excluded flow in
the list silently ends the ordered part there, the rest running unordered and even after a failure. The flows tagged
`android-only` and `pending` run afterwards as separate passes, one per tag, unless `MAESTRO_EXCLUDE` (default
`pending`) names that tag; a failed pass stops the run (`MAESTRO_EXCLUDE= make mobile-e2e` runs `pending` too). They
find elements by `testID` where text is ambiguous (the tab bar, the set cells, the sign-in fields, the finish buttons,
Settings rows); keep those ids when changing the screens. They can't run in this repo's CI, which has no device.
