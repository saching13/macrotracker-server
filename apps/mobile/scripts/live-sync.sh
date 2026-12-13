#!/bin/sh
# The sync engine against the real server: starts a throwaway stack (compose
# project mt-m1live, test-only secrets), creates an account, runs
# __tests__/sync/live.test.ts in the node container on the stack's network,
# then removes everything. Run from the repo root after `make install`:
#   apps/mobile/scripts/live-sync.sh
set -eu
cd "$(dirname "$0")/../../.."
export API_PORT=18082 FITNESS_ENABLED=true
dc() { docker compose -p mt-m1live --env-file .env.test "$@"; }
trap 'dc down -v >/dev/null 2>&1 || true' EXIT

dc up -d --build --wait db auth api
EMAIL=live-sync@example.test
PASSWORD=live-sync-password-1234
printf '%s' "$PASSWORD" | dc exec -T api node dist/cli/create-admin.js --email "$EMAIL" --password-stdin

dc run --rm -e LIVE_SYNC_URL=http://api:8080 -e LIVE_SYNC_EMAIL="$EMAIL" -e LIVE_SYNC_PASSWORD="$PASSWORD" \
  node sh -c 'cd apps/mobile && pnpm exec jest __tests__/sync/live.test.ts'
