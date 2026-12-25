#!/bin/sh
# Rewrites fixtures/body/body_vectors.json with the Flutter app's own
# measurement and Insights code (scripts/body_fixtures_test.dart). It works on
# a throwaway copy of the app, which is left as it was. The app repo is
# private, so CI can't run this; commit the JSON. Nothing in it depends on the
# day it's run, so a second run changes nothing.
#
#   scripts/gen-body-fixtures.sh [path-to-MacroTracker]   (default ../MacroTracker)
set -eu
app=$(cd "${1:-../MacroTracker}" && pwd)
root=$(cd "$(dirname "$0")/.." && pwd)
copy=$(mktemp -d)
run() { docker compose -p mt-body-fixtures -f "$copy/docker-compose.yml" run --rm -T flutter "$@" </dev/null; }
# The container writes as root, so it also has to do the cleaning.
trap 'run sh -c "rm -rf /workspace/* /workspace/.[!.]*" >/dev/null 2>&1 || true; rm -rf "$copy"; docker compose -p mt-body-fixtures down -v >/dev/null 2>&1 || true' EXIT
# Only committed files: no build output, whose paths belong to another place.
git -C "$app" archive HEAD | tar -x -C "$copy"
cp "$root/scripts/body_fixtures_test.dart" "$copy/test/"
source=$(git -C "$app" rev-parse --short HEAD)
run sh -c "flutter pub get >/dev/null && SOURCE=$source flutter test test/body_fixtures_test.dart"
mkdir -p "$root/fixtures/body"
cp "$copy/body_vectors.json" "$root/fixtures/body/"
(cd "$root" && docker compose -p "${COMPOSE_PROJECT_NAME:-mt-test}" --env-file .env.test run --rm -T node \
  npx prettier --write fixtures/body/body_vectors.json </dev/null)
