#!/bin/sh
# Rewrites fixtures/old-app/schema.sql, the Flutter app's empty database with
# its real tables and sync triggers (scripts/old_app_schema_test.dart), which
# the tests of Move From the Old App fill with made-up rows. It works on a
# throwaway copy of the app, which is left as it was. The app repo is private,
# so CI can't run this; commit the SQL.
#
#   scripts/gen-old-app-schema.sh [path-to-MacroTracker]   (default ../MacroTracker)
set -eu
app=$(cd "${1:-../MacroTracker}" && pwd)
root=$(cd "$(dirname "$0")/.." && pwd)
copy=$(mktemp -d)
run() { docker compose -p mt-old-app-schema -f "$copy/docker-compose.yml" run --rm flutter "$@"; }
# The container writes as root, so it also has to do the cleaning.
trap 'run sh -c "rm -rf /workspace/* /workspace/.[!.]*" >/dev/null 2>&1 || true; rm -rf "$copy"; docker compose -p mt-old-app-schema down -v >/dev/null 2>&1 || true' EXIT
git -C "$app" archive HEAD | tar -x -C "$copy"
cp "$root/scripts/old_app_schema_test.dart" "$copy/test/"
run sh -c 'flutter pub get >/dev/null && flutter test test/old_app_schema_test.dart'
mkdir -p "$root/fixtures/old-app"
cp "$copy/old-app-schema.sql" "$root/fixtures/old-app/schema.sql"
git -C "$app" rev-parse --short HEAD > "$root/fixtures/old-app/SOURCE"
