#!/bin/sh
# The Maestro flows against one Android device, inside the maestro image
# (make mobile-e2e). The Makefile mounts apps/mobile at /work (read-only) and
# apps/mobile/.maestro-out at /out, and passes:
#   MT_E2E_SERVER, MT_E2E_EMAIL, MT_E2E_PASSWORD  the throwaway account
#   ADB_CONNECT     unset: a USB phone; host:port: adb connect to it;
#                   "emulator": the make mobile-emulator emulator on this host
#   MT_E2E_DEVICE   the adb serial to use when more than one device is attached
#   MT_E2E_APK      an APK (relative to apps/mobile) to install first, optional
#   E2E_EXTRA_TAGS  tags kept out of the ordered pass; E2E_EXTRA_RUN: those run
#                   afterwards, one pass each
#   HOST_UID, HOST_GID  who owns /out, and who runs Maestro
# adb runs as root (USB device nodes usually need it); Maestro runs as the
# host user with HOME=/out, so its reports and logs (~/.maestro) and adb's key
# (~/.android, so a phone authorizes this "computer" once) stay readable.
set -eu

APP_ID=com.macrotracker.fitness
WAIT=${ADB_WAIT:-20}
export HOME=/out
uid=${HOST_UID:-0}
gid=${HOST_GID:-0}
# adb (root) writes its key under /out/.android; hand everything back on any exit.
trap 'chown -R "$uid:$gid" /out 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM

fail() {
  echo "mobile-e2e: $*" >&2
  exit 2
}

[ -n "${MT_E2E_SERVER:-}" ] && [ -n "${MT_E2E_EMAIL:-}" ] && [ -n "${MT_E2E_PASSWORD:-}" ] ||
  fail "set MT_E2E_SERVER, MT_E2E_EMAIL and MT_E2E_PASSWORD (a throwaway account)"

if ! adb start-server >/dev/null 2>&1; then
  fail "adb couldn't start its server on 127.0.0.1:5037. Is another adb server running on this host? Stop it with \`adb kill-server\` (or close Android Studio) and try again."
fi

case "${ADB_CONNECT:-}" in
  '') mode=usb ;;
  emulator)
    mode=emulator
    WAIT=${ADB_WAIT:-60}
    ;;
  *)
    mode=network
    i=0
    until adb connect "$ADB_CONNECT" 2>&1 | grep -q '^\(already \)\{0,1\}connected to'; do
      i=$((i + 1))
      [ "$i" -lt 3 ] || fail "adb couldn't connect to $ADB_CONNECT. Is wireless debugging on, paired with this machine (docs/mobile-install.md), and the port current? It changes when wireless debugging restarts."
      sleep 2
    done
    ;;
esac

# Wait for a device in the "device" state.
devices() { adb devices | awk 'NR > 1 && $2 == "device" { print $1 }'; }
others() { adb devices | awk 'NR > 1 && NF >= 2 && $2 != "device" { print "  " $1 " (" $2 ")" }'; }
t=0
while [ -z "$(devices)" ] && [ "$t" -lt "$WAIT" ]; do
  sleep 1
  t=$((t + 1))
done
if [ -z "$(devices)" ]; then
  stuck=$(others)
  if [ -n "$stuck" ]; then
    fail "no usable Android device. adb sees:
$stuck
unauthorized: unlock the phone and accept the \"Allow USB debugging?\" prompt; offline: reconnect it."
  fi
  case $mode in
    usb) fail "no Android device found over USB. Plug the phone in with USB debugging on (docs/mobile-install.md), and stop any adb server on the host first (\`adb kill-server\`): only one can own the USB device. For a phone on Wi-Fi or an emulator elsewhere, set ADB_CONNECT=host:port; for make mobile-emulator, ADB_CONNECT=emulator." ;;
    emulator) fail "no emulator found on this host. Start it with \`make mobile-emulator\` and wait until it has booted (\`make mobile-emulator-logs\`)." ;;
    network) fail "$ADB_CONNECT connected but isn't ready as a device." ;;
  esac
fi

if [ -n "${MT_E2E_DEVICE:-}" ]; then
  devices | grep -qx "$MT_E2E_DEVICE" || fail "MT_E2E_DEVICE=$MT_E2E_DEVICE isn't attached. Attached: $(devices | tr '\n' ' ')"
  serial=$MT_E2E_DEVICE
elif [ "$(devices | wc -l)" -gt 1 ]; then
  fail "more than one device attached; pick one with MT_E2E_DEVICE=<serial>: $(devices | tr '\n' ' ')"
else
  serial=$(devices)
fi

# An emulator that just started is listed before it has booted.
t=0
until [ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do
  [ "$t" -lt 300 ] || fail "$serial didn't finish booting in 5 minutes."
  sleep 2
  t=$((t + 2))
done
echo "mobile-e2e: using $serial ($mode)"

if [ -n "${MT_E2E_APK:-}" ]; then
  [ -f "/work/$MT_E2E_APK" ] || fail "MT_E2E_APK=$MT_E2E_APK isn't a file under apps/mobile."
  adb -s "$serial" install -r "/work/$MT_E2E_APK"
fi
adb -s "$serial" shell pm path "$APP_ID" 2>/dev/null | grep -q '^package:' ||
  fail "$APP_ID isn't installed on $serial. Build it with \`make mobile-apk-preview\` and add MT_E2E_APK=android/app/build/outputs/apk/release/app-release.apk to install it."

# A server on this machine's loopback (a local `make up`): the seed script
# reaches it directly (--network host), and the app through adb reverse, at the
# same URL.
hostport=${MT_E2E_SERVER#*://}
hostport=${hostport%%/*}
case $hostport in
  127.0.0.1:* | localhost:*) port=${hostport##*:} ;;
  127.0.0.1 | localhost) case $MT_E2E_SERVER in https:*) port=443 ;; *) port=80 ;; esac ;;
  *) port= ;;
esac
if [ -n "$port" ]; then
  adb -s "$serial" reverse "tcp:$port" "tcp:$port" >/dev/null ||
    fail "adb reverse tcp:$port failed, so the app can't reach $MT_E2E_SERVER."
  echo "mobile-e2e: forwarding the device's $hostport to this machine (adb reverse)"
fi

chown -R "$uid:$gid" /out

# Maestro picks up MAESTRO_-prefixed environment variables as flow variables,
# so the password never appears on a command line (the flows use
# ${MAESTRO_MT_PASSWORD}). Maestro still logs it where the sign-in flow types it.
export MAESTRO_MT_PASSWORD="$MT_E2E_PASSWORD"
run() {
  setpriv --reuid="$uid" --regid="$gid" --clear-groups \
    maestro test --platform android --device "$serial" -e MT_SERVER="$MT_E2E_SERVER" -e MT_EMAIL="$MT_E2E_EMAIL" "$@" .maestro
}

cd /work
run --exclude-tags="$(echo "${E2E_EXTRA_TAGS:-}" | tr ' ' ',')"
for tag in ${E2E_EXTRA_RUN:-}; do
  run --include-tags="$tag"
done
