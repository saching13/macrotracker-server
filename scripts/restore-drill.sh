#!/bin/sh
# Restore drill: on a throwaway stack (compose project mt-drill, test-only
# secrets), make an account, a diary entry and a progress photo, back up,
# destroy the stack and its volumes, start fresh, restore the backup and check
# the account signs in, the entry is back and the photo downloads with its
# sha256. Exits non-zero if anything is missing.
set -eu
cd "$(dirname "$0")/.."
export API_PORT=18083 PUBLIC_URL=http://localhost:18083 BACKUP_DIR BACKUP_UID BACKUP_GID
# Dumps are mode 600: write them as us so we can read them back.
BACKUP_UID=$(id -u)
BACKUP_GID=$(id -g)
BACKUP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/mt-drill.XXXXXX")
chmod 777 "$BACKUP_DIR"
dc() { docker compose -p mt-drill --env-file .env.test "$@"; }
trap 'dc down -v >/dev/null 2>&1 || true; rm -rf "$BACKUP_DIR"' EXIT
api=http://127.0.0.1:$API_PORT
json() { python3 -c "import json,sys; print(json.load(sys.stdin)$1)"; }
login() {
  curl -sf -X POST "$api/v1/auth/login" -H 'content-type: application/json' \
    -d '{"email":"drill@example.test","password":"drill-password-123","device":{"name":"drill","platform":"cli"},"client":"app"}'
}

echo '== a fresh server with an account and an entry'
dc up -d --build --wait db auth api backup >/dev/null
printf 'drill-password-123' | dc exec -T api node dist/cli/create-admin.js --email drill@example.test --password-stdin
token=$(login | json "['access_token']")
curl -sf -X POST "$api/macro/v1/entries" -H "authorization: Bearer $token" -H 'content-type: application/json' \
  -d '{"date":"2026-11-03","kcal":432,"protein_g":21}' >/dev/null
# A 1x1 baseline JPEG (no metadata), its bytes uploaded and its row synced.
photo=$BACKUP_DIR/drill.jpg
python3 - "$photo" <<'EOF'
import sys
seg = lambda m, p: bytes([0xFF, m]) + (len(p) + 2).to_bytes(2, 'big') + p
jpeg = (b'\xff\xd8' + seg(0xE0, b'JFIF\0\x01\x01\0\0\x01\0\x01\0\0') + seg(0xDB, b'\0' + b'\x01' * 64)
        + seg(0xC0, b'\x08\0\x01\0\x01\x01\x01\x11\0')
        + seg(0xC4, b'\x00' + b'\x01' + b'\0' * 15 + b'\x00') + seg(0xC4, b'\x10' + b'\x01' + b'\0' * 15 + b'\x00')
        + seg(0xDA, b'\x01\x01\x00\x00\x3f\x00') + b'\x3f' + b'\xff\xd9')
open(sys.argv[1], 'wb').write(jpeg)
EOF
sha=$(sha256sum "$photo" | cut -d' ' -f1)
curl -sf -X PUT "$api/fitness/v1/photos/$sha" -H "authorization: Bearer $token" -H 'content-type: image/jpeg' \
  --data-binary @"$photo" >/dev/null
schema=$(curl -sf "$api/fitness/v1/sync/status" -H "authorization: Bearer $token" | json "['schema']['max']")
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -sf -X POST "$api/fitness/v1/sync/push" -H "authorization: Bearer $token" -H 'content-type: application/json' \
  -d '{"schema_version":'"$schema"',"client_now":"'"$now"'","changes":[{"change_id":"7d2f7e0c-3a52-4a8e-9d43-0a4b9b1d6c01","table":"fit_progress_photos","id":"5b0c6f1e-8f0a-4c5e-9b6d-2f8e7a1c3d40","op":"insert","changed_at":"'"$now"'","row":{"id":"5b0c6f1e-8f0a-4c5e-9b6d-2f8e7a1c3d40","date":"2026-11-03","pose":"front","blob_sha256":"'"$sha"'","width":1,"height":1,"content_type":"image/jpeg","note":null}}]}' >/dev/null

echo '== back up, then lose everything'
dc exec -T backup /backup.sh now
dump=$(ls "$BACKUP_DIR"/macrotracker-*.dump | tail -1)
ls "$BACKUP_DIR"/macrotracker-photos-*.tar >/dev/null
dc down -v >/dev/null 2>&1
dc up -d --wait db auth api backup >/dev/null
if login >/dev/null 2>&1; then echo 'the account survived a wipe?' >&2; exit 1; fi

echo '== restore'
scripts/restore.sh "$dump" -p mt-drill --env-file .env.test
token=$(login | json "['access_token']")
kcal=$(curl -sf "$api/macro/v1/day?date=2026-11-03" -H "authorization: Bearer $token" | json "['totals']['kcal']")
[ "$kcal" = 432 ] || [ "$kcal" = 432.0 ] || { echo "expected 432 kcal after restore, got $kcal" >&2; exit 1; }
curl -sf "$api/fitness/v1/photos/$sha" -H "authorization: Bearer $token" -o "$BACKUP_DIR/restored.jpg"
got=$(sha256sum "$BACKUP_DIR/restored.jpg" | cut -d' ' -f1)
[ "$got" = "$sha" ] || { echo "expected photo $sha after restore, got $got" >&2; exit 1; }
listed=$(curl -sf "$api/fitness/v1/export" -H "authorization: Bearer $token" | json "['photos'][0]['sha256']")
[ "$listed" = "$sha" ] || { echo "the export doesn't list the restored photo" >&2; exit 1; }
echo "restore drill passed: the account signs in, its diary is back ($kcal kcal) and its photo too ($sha)"
