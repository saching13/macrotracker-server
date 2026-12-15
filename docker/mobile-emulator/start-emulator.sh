#!/bin/sh
# Creates the AVD on first start (in the mt-avd volume), then runs the
# emulator headless. make mobile-emulator runs this with --network host: the
# emulator's adb port is then 127.0.0.1:5555 on the host, where the maestro
# container's adb server finds it (ADB_CONNECT=emulator), and the app reaches
# the host's own 127.0.0.1 as 10.0.2.2.
set -eu

[ -c /dev/kvm ] || {
  echo "mobile-emulator: no /dev/kvm in the container. The emulator needs KVM (hardware virtualization) on a Linux host." >&2
  exit 2
}

ini=/avd/mt.avd/config.ini
if [ ! -f "$ini" ]; then
  mkdir -p /avd
  echo no | avdmanager create avd --force --name mt --package "$SYSTEM_IMAGE" --device pixel_7
fi

# Set a key in config.ini, replacing any line that already sets it (avdmanager
# writes some of these, and earlier versions of this script appended them).
set_key() {
  sed -i "/^$1[[:space:]]*=/d" "$ini"
  echo "$1=$2" >>"$ini"
}
# Room for the app's database and photos. No hardware keyboard, so the
# on-screen one comes up like on a phone: Maestro's hideKeyboard is a Back
# press on Android, which leaves the screen when no keyboard is showing.
set_key disk.dataPartition.size 4G
set_key hw.ramSize 3072
set_key hw.keyboard no

# A container stopped hard (or killed with the host) leaves the emulator's
# lock files behind, and the next start refuses the AVD as "already in use".
# Only this container uses the volume, so any lock here is stale.
rm -rf /avd/mt.avd/*.lock /avd/mt.avd/*/*.lock

exec emulator -avd mt -port 5554 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot -no-metrics -accel on
