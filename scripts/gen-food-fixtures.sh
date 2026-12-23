#!/bin/sh
# Rewrites fixtures/foods/{search,rules}.json from fixtures/foods/inputs.json
# with the Flutter app's own search, region, serving and Open Food Facts code
# (scripts/food_fixtures_test.dart). It works on a throwaway copy of the app,
# which is left as it was. The app repo is private, so CI can't run this;
# commit the JSON.
#
#   scripts/gen-food-fixtures.sh [path-to-MacroTracker]   (default ../MacroTracker)
set -eu
app=$(cd "${1:-../MacroTracker}" && pwd)
root=$(cd "$(dirname "$0")/.." && pwd)
copy=$(mktemp -d)
run() { docker compose -p mt-food-fixtures -f "$copy/docker-compose.yml" run --rm flutter "$@"; }
# The container writes as root, so it also has to do the cleaning.
trap 'run sh -c "rm -rf /workspace/* /workspace/.[!.]*" >/dev/null 2>&1 || true; rm -rf "$copy"; docker compose -p mt-food-fixtures down -v >/dev/null 2>&1 || true' EXIT
# Only committed files: no build output, whose paths belong to another place.
git -C "$app" archive HEAD | tar -x -C "$copy"
cp "$root/scripts/food_fixtures_test.dart" "$copy/test/"
mkdir "$copy/food-fixtures"
cp "$root/fixtures/foods/inputs.json" "$copy/food-fixtures/"
run sh -c 'flutter pub get >/dev/null && flutter test test/food_fixtures_test.dart'
cp "$copy/food-fixtures/search.json" "$copy/food-fixtures/rules.json" "$root/fixtures/foods/"
git -C "$app" rev-parse --short HEAD > "$root/fixtures/foods/SOURCE"
