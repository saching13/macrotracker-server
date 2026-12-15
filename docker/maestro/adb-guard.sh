# shellcheck shell=sh
# Sourced by run-e2e and adb-pair before they run any adb command.
#
# These containers use the host's network (the device's server and the emulator
# are on the host's loopback), so 127.0.0.1:5037, adb's server port, is the
# host's. Maestro 2.13.0 only finds devices through an adb server on that port
# (dadb's AdbServer, hard-coded; it starts one there if none answers), so the
# container can't move its server to a private port. Instead it refuses to
# start while something already listens there: an adb client from the container
# would use (or, on a version mismatch, kill and replace) the host's server, and
# pair or connect devices on the host's behalf.
host_adb_guard() {
  if bash -c 'exec 3<>/dev/tcp/127.0.0.1/5037' 2>/dev/null; then
    echo "$1: an adb server is already running on this host (127.0.0.1:5037), from the Android SDK or Android Studio. Stop it first (\`adb kill-server\`, or quit Android Studio): this container shares the host's network and starts its own server on that port, which Maestro needs." >&2
    exit 2
  fi
}
