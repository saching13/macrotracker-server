#!/bin/sh
# Pairs a phone for wireless debugging (make mobile-adb-pair PAIR=ip:port).
# Runs as the host user with HOME=/out (apps/mobile/.maestro-out), so the key
# the phone trusts is the one make mobile-e2e's adb uses later. adb asks for the
# six-digit code shown next to the pairing port.
set -eu
# shellcheck source=adb-guard.sh
. /usr/local/lib/adb-guard.sh

[ -n "${1:-}" ] || {
  echo "usage: make mobile-adb-pair PAIR=ip:port (Developer options › Wireless debugging › Pair device with pairing code)" >&2
  exit 2
}
host_adb_guard mobile-adb-pair
export HOME=/out
adb pair "$1"
