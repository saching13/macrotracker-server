#!/bin/sh
# Rewrites fixtures/switch with the Flutter app's own importers and backup code
# (scripts/switch_fixtures_test.dart): made-up history exports with what the
# app reads in them, and a made-up database's backup. If the new app's export
# is there (from-new-app.json.gz), the old app also restores it and checks
# every row. It works on a throwaway copy of the app, which is left as it was.
# The app repo is private, so CI can't run this; commit the files. Nothing in
# them depends on the day it's run, so a second run changes nothing.
#
#   scripts/gen-switch-fixtures.sh [path-to-MacroTracker]   (default ../MacroTracker)
set -eu
app=$(cd "${1:-../MacroTracker}" && pwd)
root=$(cd "$(dirname "$0")/.." && pwd)
copy=$(mktemp -d)
run() { docker compose -p mt-switch-fixtures -f "$copy/docker-compose.yml" run --rm -T flutter "$@" </dev/null; }
# The container writes as root, so it also has to do the cleaning.
trap 'run sh -c "rm -rf /workspace/* /workspace/.[!.]*" >/dev/null 2>&1 || true; rm -rf "$copy"; docker compose -p mt-switch-fixtures down -v >/dev/null 2>&1 || true' EXIT
# Only committed files: no build output, whose paths belong to another place.
git -C "$app" archive HEAD | tar -x -C "$copy"
cp "$root/scripts/switch_fixtures_test.dart" "$copy/test/"
mkdir -p "$root/fixtures/switch" "$copy/switch"
for file in old-app.json.gz.enc from-new-app.json.gz; do
  if [ -f "$root/fixtures/switch/$file" ]; then cp "$root/fixtures/switch/$file" "$copy/switch/"; fi
done
source=$(git -C "$app" rev-parse --short HEAD)
run sh -c "flutter pub get >/dev/null && SOURCE=$source flutter test test/switch_fixtures_test.dart"
rm -f "$copy/switch/from-new-app.json.gz"
cp "$copy"/switch/* "$root/fixtures/switch/"
(cd "$root" && docker compose -p "${COMPOSE_PROJECT_NAME:-mt-test}" --env-file .env.test run --rm -T node \
  npx prettier --write 'fixtures/switch/*.json' </dev/null)
