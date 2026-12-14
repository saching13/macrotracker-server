#!/bin/sh
# Restores a dump from the backup service into this stack's database,
# replacing everything in the `app` and `auth` schemas (all accounts and data),
# and the progress photos from the archive made with it
# (macrotracker-photos-<same stamp>.tar next to the dump), replacing every
# photo file. Without that archive the photo files are left as they are.
#
#   scripts/restore.sh backups/macrotracker-YYYYMMDDTHHMMSSZ.dump [compose args…]
#
# e.g. on a tunnel deployment: scripts/restore.sh <file> -p macrotracker -f compose.yaml -f compose.tunnel.yaml
# Stops the API and auth while it runs. The dump must come from this server
# version or older (the API migrates it forward when it starts).
set -eu
file=$1
shift
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }
base=$(basename "$file" .dump)
photos=$(dirname "$file")/macrotracker-photos-${base#macrotracker-}.tar
dc() { docker compose "$@"; }
args="$*"

# shellcheck disable=SC2086
dc $args stop api auth
# shellcheck disable=SC2086
dc $args exec -T db psql -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres \
  -c 'SET client_min_messages = warning' \
  -c 'DROP SCHEMA IF EXISTS app CASCADE' -c 'DROP SCHEMA IF EXISTS auth CASCADE'
# shellcheck disable=SC2086
dc $args exec -T db pg_restore -U supabase_admin -d postgres --exit-on-error < "$file"
if [ -f "$photos" ]; then
  # In a one-off API container (its user owns the volume), while the API is stopped.
  # shellcheck disable=SC2086
  dc $args run --rm --no-deps -T api sh -c \
    'find /data/fitness-photos -mindepth 1 -delete && tar -xf - -C /data/fitness-photos' < "$photos"
  echo "restored photos from $photos"
else
  echo "no photo archive at $photos: photo files left as they are" >&2
fi
# shellcheck disable=SC2086
dc $args up -d --wait auth api
echo "restored $file"
