# Trial on the simulator (Task 5)

2026-12-22, iPhone 18 Pro simulator, iOS 27.0, Xcode 27.1, a **Release** build (`__DEV__` false). Screenshots were
not kept.

Versions: expo 58.1.1, react-native 0.88.1, react 19.3.0, expo-router 58.0.34, react-native-screens 4.30.1,
expo-file-system 58.0.16, expo-sqlite 58.0.18 (all as in `apps/mobile`), plus **expo-camera 58.0.15** (published
2026-12-12, past the 7-day minimum age) and expo-document-picker 58.0.5 (not needed, see 3).

| Question                                                                      | Answer                                                                        |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Search tab opens a full-screen Log Food, focused, and returns to the same tab | **Yes**, system parts only                                                    |
| expo-camera builds in Release                                                 | **Yes**                                                                       |
| expo-camera reads EAN-13 / UPC-A                                              | **Not proven.** Its image scan reads only QR on iOS; needs the owner's iPhone |
| Folder picker reads another app's database, `-wal` and photo folder           | **Yes**, with `Directory.pickDirectoryAsync()`                                |
| Old app's database                                                            | `Documents/macro_tracker.sqlite`, from source; its folder is shown in Files   |

## 1. Search tab

Mark the tab `disabled`: iOS then never selects it, but expo-router still sends `tabPress`, which opens the modal. The
current tab stays selected underneath, so closing returns to it with nothing to remember.

```tsx
// app/(tabs)/_layout.tsx
<NativeTabs.Trigger name="log" role="search" disabled testID="tab-log" accessibilityLabel="Log Food"
  listeners={{ tabPress: () => router.push('/log-food') }} />

// app/_layout.tsx
<Stack.Screen name="log-food" options={{ presentation: 'fullScreenModal', headerShown: true, title: 'Log Food' }} />

// app/log-food.tsx: `autoFocus` is Android only, so focus when the screen has finished opening
const bar = useRef<SearchBarCommands>(null);
useEffect(() => navigation.addListener('transitionEnd', (e) => { if (!e.data.closing) bar.current?.focus(); }), [navigation]);
<Stack.SearchBar ref={bar} placement="stacked" hideWhenScrolling={false} hideNavigationBar={false} obscureBackground={false} … />
```

Seen: opened from Diary and Body, keyboard up, typing works, Close returns to that tab; a double tap needs one Close
(`a1-open`, `a2-typed`, `a3-closed`, `b0-double`). The button stays separate when scrolling shrinks the bar
(`b2-minimized`). It isn't dimmed, and accessibility reports it as enabled with the label "Log Food".

- The route `app/(tabs)/log` must exist. `disabled` stops only taps: a link to `/log` would still select it, so make
  that route redirect. (Not tried.)
- **Don't set `disableAutomaticSearchActivation`**: on iOS 27 the button then joins the other tabs (`d0-tabs`).
- While the field is focused, iOS shows its own X beside it (ends the search), under the screen's Close X. Two X's on
  screen: consider "Cancel" as text for the screen's. The barcode button fits in the navigation bar, not beside the field.
- `AppTabs` in `packages/native-ui` takes no `role`, `disabled` or `listeners` yet; it needs them.
- `UISearchTab` needs iOS 26.1+ (type docs). Older iOS wasn't tried.
- Fallbacks that also worked: `prominent disabled` with a magnifying glass icon and no role (iOS 27 only; its `testID`
  wasn't found by Maestro) (`c0-tabs`, `c1-open`); or the plain search tab, which shows Log Food inside the tab with the
  field at the bottom (`e1-open`).

## 2. Camera

```json
["expo-camera", { "cameraPermission": "…", "microphonePermission": false, "recordAudioAndroid": false }]
```

This leaves no microphone text in Info.plist.

- `scanFromURLAsync` on iOS uses a QR-only detector and ignores the types asked for. In the app: QR read; EAN-13 and
  UPC-A gave `[]` (`s0-images`). So it can't stand in for the camera, in tests or as a "scan from photo" feature.
- As a check on the pictures and on iOS itself, a throwaway native module ran Apple's Vision on the same files: EAN-13
  `4006381333931`, and UPC-A as **13 digits**, type EAN-13, `0036000291452`. On the simulator only Vision's revisions 1
  and 2 read them; 3 and 4 found nothing. This is not expo-camera's code path.
- **Digits, from expo-camera's source** (`BarcodeScannerUtils.normalizeBarcodeValue`): iOS has no UPC-A type; it's
  reported as `ean13`, and expo-camera drops one leading 0 from any EAN-13. So expect UPC-A as **12 digits with type
  `ean13`**. Never branch on the type. Look up by every form of the number (12 digits, and 13 with a 0 in front).
- **No camera, not asked yet, or denied: all look the same.** `CameraView` is an empty box and sends `onCameraReady`,
  never `onMountError` (`s1-camera-undetermined`, `s3-denied`). `isAvailableAsync` throws on iOS. So decide from
  `useCameraPermissions()` and don't show the camera until `granted`.
- Denied gives `{status: 'denied', canAskAgain: false}`; `Linking.openSettings()` leaves for Settings (on the simulator
  it showed the top page, `s4-settings`).
- **Maestro grants every permission at `launchApp`.** Use `launchApp: {permissions: {camera: unset}}` or `deny`.
- Enter Number must always be on the screen: on the simulator it's the only way in.

**For the owner's iPhone:** one EAN-13 and one UPC-A package, noting `type` and `data`; then `upc_e` and `ean8`.

## 3. Old app's folder

A second app with file sharing on played the old app: database open in WAL mode, 2 rows in the main file and 3 only in
the `-wal`, and `progress_photos/` with 3 images.

```ts
const src = await Directory.pickDirectoryAsync(); // cancel rejects: code ERR_FILE_PICKING_CANCELLED
const into = new Directory(Paths.cache, 'import');
into.create({ intermediates: true });
for (const s of ['', '-wal']) {
  // same names, side by side
  const f = new File(src, 'macro_tracker.sqlite' + s);
  if (f.exists) await f.copy(new File(into, f.name));
}
const db = await SQLite.openDatabaseAsync(
  'macro_tracker.sqlite',
  { useNewConnection: true },
  into.uri.replace('file://', '').replace(/\/$/, ''),
); // a path, not a URI
const photos = new Directory(src, 'progress_photos').list();
```

| Copied                          | Rows                                   |
| ------------------------------- | -------------------------------------- |
| db, `-wal`, `-shm`              | 5, newest present                      |
| db, `-wal`                      | 5, newest present                      |
| db only                         | **2: the newest are silently missing** |
| db only, source not in WAL mode | 5                                      |

`PRAGMA user_version` read 11, and a photo copied and displayed (`f0` to `f4`, `g1-delete-mode`). Checksums of the
source files were the same afterwards.

- The picker opened on Recents, or on the last place used. Path to describe to the person: Browse, On My iPhone,
  MacroTracker, Open. The files are gray there; only folders can be picked.
- The picked folder's `name` is `Documents`, not the app's name: check it by whether `macro_tracker.sqlite` is in it.
  Someone can also press Open on On My iPhone or inside `progress_photos`; answer with where to look.
- Copy everything needed at once. Access after a restart wasn't tested; don't rely on it.
- Ask for the old app to be closed first, so the files aren't copied halfway through a write.
- **expo-document-picker doesn't do this.** It can't pick a folder (no Open button, `h0-docfolder`), and copies files
  under random names, which separates a database from its `-wal` (`g5-doc`). Leave it out.

## 4. The real old app, from its source

There's no Flutter on the Mac, so none of this was seen running.

- Database: **`Documents/macro_tracker.sqlite`**. `driftDatabase(name: 'macro_tracker')` (`lib/core/db/app_database.dart`)
  with no options; drift_flutter 0.2.7, the locked version, uses `getApplicationDocumentsDirectory()/$name.sqlite`.
  Schema 11 (drift keeps it in `user_version`).
- Photos: **`Documents/progress_photos/<file_name>`** (`lib/features/body_metrics/progress_photos.dart`); names are in the
  `progress_photos` table. Backups are in `Documents/Backups`.
- Info.plist has `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace`, both true, so it shows in Files under On
  My iPhone as **MacroTracker**. Id `com.sachig2013.macrotracker` in the project; a sideloading tool may change it, but
  the picker doesn't depend on it.
- **There is probably no `-wal`.** Nothing in the app sets a journal mode, and drift doesn't either, so SQLite's default
  (`delete`) applies. Copy the `-wal` if it exists; don't require it. If a `macro_tracker.sqlite-journal` exists, a write
  was cut short: ask to open and close the old app, then try again. (That case wasn't tried.)
- To confirm on the owner's iPhone: Files, On My iPhone, MacroTracker shows `macro_tracker.sqlite`.
