#!/bin/bash
# Backups for the compose stack, into /backups: the `app` (our data) and
# `auth` (GoTrue accounts) schemas, in pg_dump's custom format, and the
# progress photo volume (mounted at /photos) as a tar with the same stamp:
#
#   macrotracker-<stamp>.dump  macrotracker-photos-<stamp>.tar
#
#   backup.sh         run forever: a dump every day at BACKUP_HOUR (UTC)
#   backup.sh now     one dump, then exit
#
# Keeps BACKUP_KEEP_DAYS days of dumps. Restore with scripts/restore.sh.
set -euo pipefail
BACKUP_HOUR=${BACKUP_HOUR:-3}
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
export PGHOST=db PGUSER=supabase_admin PGDATABASE=postgres

dump() {
  local stamp f p rc
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  f=/backups/macrotracker-$stamp.dump
  pg_dump --format=custom --schema=app --schema=auth --file="$f.part"
  chmod 600 "$f.part"
  mv "$f.part" "$f"
  echo "backup: wrote $f ($(du -h "$f" | cut -f1))"
  if [ -d /photos ]; then
    # Images are already compressed: a plain tar. Files are named by their sha256. The API keeps running:
    # uploads in flight (*.tmp) are left out, and a file swept while tar runs is not a failure. Exit 1 is
    # "some files changed or vanished" (GNU tar) or "a file couldn't be read" (busybox, this image's tar,
    # which archives the rest); 2 and up, or an archive that doesn't read back, is a real failure.
    p=/backups/macrotracker-photos-$stamp.tar
    local quiet=()
    if tar --version 2>/dev/null | grep -q 'GNU tar'; then
      quiet=(--warning=no-file-changed --warning=no-file-removed)
    fi
    rc=0
    (umask 077 && tar -cf "$p.part" -C /photos "${quiet[@]}" --exclude='*.tmp' .) || rc=$?
    if [ "$rc" -eq 1 ] && tar -tf "$p.part" >/dev/null; then
      echo "backup: photos changed while archiving them; kept what was there"
      rc=0
    fi
    if [ "$rc" -ne 0 ]; then
      rm -f "$p.part"
      echo "backup: archiving the photos failed ($rc)" >&2
      return 1
    fi
    mv "$p.part" "$p"
    echo "backup: wrote $p ($(du -h "$p" | cut -f1))"
  fi
  find /backups -maxdepth 1 \( -name 'macrotracker-*.dump' -o -name 'macrotracker-photos-*.tar' \) \
    -mtime +"$BACKUP_KEEP_DAYS" -delete
}

if [ "${1:-}" = now ]; then
  dump
  exit 0
fi

until pg_isready -q; do sleep 5; done
echo "backup: daily at ${BACKUP_HOUR}:00 UTC, keeping ${BACKUP_KEEP_DAYS} days"
while true; do
  next=$(date -u -d "$(date -u +%F) $(printf '%02d' "$BACKUP_HOUR"):00:00" +%s)
  [ "$next" -le "$(date -u +%s)" ] && next=$((next + 86400))
  sleep $((next - $(date -u +%s)))
  dump || echo "backup: FAILED" >&2
done
