#!/bin/sh
# Web end-to-end tests: starts a throwaway stack (compose project mt-e2e,
# test-only secrets), creates an account, runs Playwright in its official
# image on the stack's network, then removes everything. To run two at once,
# give the second its own stack: E2E_STACK=mt-e2e-phone E2E_PORT=18082.
set -eu
STACK=${E2E_STACK:-mt-e2e}
cd "$(dirname "$0")/.."
PW_VERSION=$(node -p 'require("./apps/web/node_modules/@playwright/test/package.json").version' 2>/dev/null ||
  docker run --rm -v "$PWD":/w -w /w node:26-alpine node -p 'require("./apps/web/node_modules/@playwright/test/package.json").version')
# Open sign-up so the web sign-up flow is covered too.
export PUBLIC_URL=http://api:8080 API_PORT=${E2E_PORT:-18081} SIGNUP=open
# Both projects run from one address: many sign-ins in the 15-minute window,
# and more requests a minute than one person makes.
export AUTH_RATE_LIMIT_MAX=1000 REFRESH_RATE_LIMIT_MAX=5000 RATE_LIMIT_MAX=5000
dc() { docker compose -p "$STACK" --env-file .env.test "$@"; }
trap 'dc down -v >/dev/null 2>&1 || true' EXIT

dc up -d --build --wait db auth api
EMAIL=e2e@example.test
PASSWORD=e2e-password-1234
printf '%s' "$PASSWORD" | dc exec -T api node dist/cli/create-admin.js --email "$EMAIL" --password-stdin
# A second person, for the shared library.
printf '%s' "$PASSWORD" | dc exec -T api node dist/cli/create-admin.js --email friend@example.test --password-stdin

docker run --rm --network "${STACK}_default" --ipc=host \
  -v "$PWD":/work -w /work/apps/web \
  -e CI="${CI:-}" -e SCREENSHOTS="${SCREENSHOTS:-}" -e E2E_URL=http://api:8080 -e E2E_EMAIL="$EMAIL" -e E2E_EMAIL_2=friend@example.test -e E2E_PASSWORD="$PASSWORD" \
  "mcr.microsoft.com/playwright:v$PW_VERSION-noble" \
  node_modules/.bin/playwright test --output "test-results/$STACK" "$@"
