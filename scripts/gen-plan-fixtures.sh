#!/bin/sh
# Rewrites fixtures/plan/plan_vectors.json with the Flutter app's own goal,
# program and check-in code (scripts/plan_fixtures_test.dart), from the
# histories in its engine vectors. It works on a throwaway copy of the app,
# which is left as it was. The app repo is private, so CI can't run this;
# commit the JSON. The app's code reads today's date, so every run moves the
# dates in it, and what depends on them.
#
#   scripts/gen-plan-fixtures.sh [path-to-MacroTracker]   (default ../MacroTracker)
set -eu
app=$(cd "${1:-../MacroTracker}" && pwd)
root=$(cd "$(dirname "$0")/.." && pwd)
copy=$(mktemp -d)
run() { docker compose -p mt-plan-fixtures -f "$copy/docker-compose.yml" run --rm flutter "$@"; }
# The container writes as root, so it also has to do the cleaning.
trap 'run sh -c "rm -rf /workspace/* /workspace/.[!.]*" >/dev/null 2>&1 || true; rm -rf "$copy"; docker compose -p mt-plan-fixtures down -v >/dev/null 2>&1 || true' EXIT
# Only committed files: no build output, whose paths belong to another place.
git -C "$app" archive HEAD | tar -x -C "$copy"
cp "$root/scripts/plan_fixtures_test.dart" "$copy/test/"
run sh -c 'flutter pub get >/dev/null && flutter test test/plan_fixtures_test.dart'
cp "$copy/plan_vectors.json" "$root/fixtures/plan/"
(cd "$root" && docker compose -p mt-test --env-file .env.test run --rm -T node \
  npx prettier --write fixtures/plan/plan_vectors.json </dev/null)
git -C "$app" rev-parse --short HEAD > "$root/fixtures/plan/SOURCE"
