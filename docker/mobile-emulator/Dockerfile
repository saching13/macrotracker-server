# syntax=docker/dockerfile:1
# A headless Android emulator for the Maestro flows without a phone
# (make mobile-emulator). Needs KVM on the host (/dev/kvm): x86_64 Android runs
# at near-native speed with it and is far too slow without it. Software
# rendering (SwiftShader), no window, no audio. The AVD lives in the mt-avd
# volume, so the installed app and its data survive a restart.
# Android 15 with Google APIs (adb can run as root there, which Maestro's
# airplane-mode command needs).
#
# Every download is pinned and checked: sdkmanager always installs the newest
# emulator and system image, so they're fetched by hand instead, at fixed
# revisions, and unpacked where sdkmanager would put them. avdmanager reads the
# system image's source.properties but only accepts an emulator with the
# package.xml sdkmanager would write, so that's written here (keep its revision
# in step with EMULATOR_BUILD). Google's repository index
# (dl.google.com/android/repository/repository2-3.xml and
# sys-img/google_apis/sys-img2-3.xml) publishes a sha1 for each, checked once;
# the sha256 here is of that verified file. The command-line tools (avdmanager)
# are the same release as docker/mobile-android.

FROM eclipse-temurin:17-jre-noble
ARG CMDLINE_TOOLS=13114758
ARG CMDLINE_TOOLS_SHA256=7ec965280a073311c339e571cd5de778b9975026cfcbe79f2b1cdcb1e15317ee
# Emulator 37.3.10 (stable channel).
ARG EMULATOR_BUILD=16970787
ARG EMULATOR_SHA256=a4405349d8a9c52136ab7861e5331dc40e85574bd91cb8889a298a2ff4c52e26
# system-images;android-35;google_apis;x86_64, revision 9.
ARG SYSTEM_IMAGE_ZIP=x86_64-35_r09.zip
ARG SYSTEM_IMAGE_SHA256=c67b9ba0ff5bc0eb6d046871bfa228af14d4d47b02f0cdae94f048e511b7566e

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    ANDROID_AVD_HOME=/avd \
    SYSTEM_IMAGE="system-images;android-35;google_apis;x86_64"
ENV PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$PATH

# The emulator's shared libraries for a headless run.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl unzip ca-certificates libpulse0 libnss3 libxcomposite1 \
      libxcursor1 libxdamage1 libxi6 libxtst6 libxkbfile1 libgl1 libegl1 libdbus-1-3 libbsd0 \
 && rm -rf /var/lib/apt/lists/*

RUN set -e; repo=https://dl.google.com/android/repository; \
    # The emulator only accepts an SDK root with platforms/ and platform-tools/
    # ("Broken AVD system path"); adb itself is in the maestro image.
    mkdir -p $ANDROID_HOME/cmdline-tools $ANDROID_HOME/system-images/android-35/google_apis \
      $ANDROID_HOME/platforms $ANDROID_HOME/platform-tools; \
    curl -fsSL -o /tmp/tools.zip "$repo/commandlinetools-linux-${CMDLINE_TOOLS}_latest.zip"; \
    echo "${CMDLINE_TOOLS_SHA256}  /tmp/tools.zip" | sha256sum -c -; \
    unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools; \
    mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest; \
    rm /tmp/tools.zip; \
    curl -fsSL -o /tmp/emulator.zip "$repo/emulator-linux_x64-${EMULATOR_BUILD}.zip"; \
    echo "${EMULATOR_SHA256}  /tmp/emulator.zip" | sha256sum -c -; \
    unzip -q /tmp/emulator.zip -d $ANDROID_HOME; \
    rm /tmp/emulator.zip; \
    printf '%s' '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' \
      '<ns2:repository xmlns:ns2="http://schemas.android.com/repository/android/common/02"' \
      ' xmlns:ns5="http://schemas.android.com/repository/android/generic/02">' \
      '<localPackage path="emulator" obsolete="false">' \
      '<type-details xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="ns5:genericDetailsType"/>' \
      '<revision><major>37</major><minor>3</minor><micro>10</micro></revision>' \
      '<display-name>Android Emulator</display-name></localPackage></ns2:repository>' \
      >$ANDROID_HOME/emulator/package.xml; \
    curl -fsSL -o /tmp/image.zip "$repo/sys-img/google_apis/${SYSTEM_IMAGE_ZIP}"; \
    echo "${SYSTEM_IMAGE_SHA256}  /tmp/image.zip" | sha256sum -c -; \
    unzip -q /tmp/image.zip -d $ANDROID_HOME/system-images/android-35/google_apis; \
    rm /tmp/image.zip; \
    yes | sdkmanager --licenses >/dev/null; \
    sdkmanager --list_installed 2>/dev/null >/tmp/installed; \
    grep -qE '^ *emulator +\| 37\.3\.10 ' /tmp/installed; \
    grep -qE "^ *${SYSTEM_IMAGE} +\| 9 " /tmp/installed; \
    rm /tmp/installed; \
    emulator -version | grep -qF "build_id ${EMULATOR_BUILD}"

COPY start-emulator.sh /usr/local/bin/start-emulator
CMD ["start-emulator"]
