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

if [ ! -f /avd/mt.avd/config.ini ]; then
  mkdir -p /avd
  echo no | avdmanager create avd --force --name mt --package "$SYSTEM_IMAGE" --device pixel_7
  # Room for the app's database and photos, and a hardware keyboard so the
  # on-screen one doesn't cover the fields Maestro types into.
  printf 'disk.dataPartition.size=4G\nhw.keyboard=yes\nhw.ramSize=3072\n' >>/avd/mt.avd/config.ini
fi

exec emulator -avd mt -port 5554 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot -accel on
