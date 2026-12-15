# syntax=docker/dockerfile:1
# Runs the mobile app's Maestro flows against an Android device (make mobile-e2e):
# a JRE, the Maestro CLI and adb (platform-tools). The device is a USB phone
# (the container runs its own adb server on /dev/bus/usb), a phone or emulator
# reached over the network (adb connect), or the emulator from make mobile-emulator.
# make mobile-adb-pair runs adb-pair here to pair a phone for wireless debugging.
# Nothing secret is baked in: the account comes in at run time (run-e2e.sh).
#
# Both downloads are pinned and checked: Maestro from its GitHub release (sha256
# from the release's checksums_sha256.txt), platform-tools from Google (Google
# publishes a sha1, checked once; the sha256 here is of that verified file).

FROM eclipse-temurin:17-jre-noble
ARG MAESTRO_VERSION=2.13.0
ARG MAESTRO_SHA256=ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff
ARG PLATFORM_TOOLS=37.0.3
ARG PLATFORM_TOOLS_SHA256=214548146cadb2ca3508143d8a1d4be4c59de5bb837253e3ede89ed74cf450d1

ENV PATH=/opt/maestro/bin:/opt/platform-tools:$PATH \
    MAESTRO_CLI_NO_ANALYTICS=1 \
    MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true \
    MAESTRO_DISABLE_UPDATE_CHECK=true

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL -o /tmp/maestro.zip \
      "https://github.com/mobile-dev-inc/Maestro/releases/download/cli-${MAESTRO_VERSION}/maestro.zip" \
 && echo "${MAESTRO_SHA256}  /tmp/maestro.zip" | sha256sum -c - \
 && unzip -q /tmp/maestro.zip -d /opt \
 && rm /tmp/maestro.zip \
 && curl -fsSL -o /tmp/pt.zip \
      "https://dl.google.com/android/repository/platform-tools_r${PLATFORM_TOOLS}-linux.zip" \
 && echo "${PLATFORM_TOOLS_SHA256}  /tmp/pt.zip" | sha256sum -c - \
 && unzip -q /tmp/pt.zip -d /opt \
 && rm /tmp/pt.zip

COPY adb-guard.sh /usr/local/lib/adb-guard.sh
COPY run-e2e.sh /usr/local/bin/run-e2e
COPY adb-pair.sh /usr/local/bin/adb-pair
WORKDIR /work
