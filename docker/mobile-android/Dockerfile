# syntax=docker/dockerfile:1
# Builds the mobile app's Android APK (make mobile-apk-dev / make mobile-apk).
# The repo is mounted at /work with node_modules already installed by
# `make install` (pnpm-workspace.yaml installs both musl and glibc native
# binaries, so the same node_modules works here and in the alpine node service).
#
# Versions match Expo SDK 58 / React Native 0.88 (react-native/gradle/libs.versions.toml):
# compileSdk 37, build-tools 37.0.0, NDK 27.1.12297006; AGP 9 needs JDK 17+.

FROM node:26-bookworm-slim AS node

FROM eclipse-temurin:17-jdk-noble
ARG CMDLINE_TOOLS=13114758
ARG ANDROID_PLATFORM=android-37.0
ARG BUILD_TOOLS=37.0.0
ARG NDK=27.1.12297006
ARG CMAKE=3.22.1

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_USER_HOME=/gradle \
    CI=1 \
    EXPO_NO_TELEMETRY=1
ENV PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH

# Node from the official image (glibc build); Gradle runs it for autolinking and bundling.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl unzip git ca-certificates libatomic1 \
 && rm -rf /var/lib/apt/lists/*

RUN mkdir -p $ANDROID_HOME/cmdline-tools \
 && curl -fsSL -o /tmp/tools.zip "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS}_latest.zip" \
 && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools \
 && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
 && rm /tmp/tools.zip \
 && yes | sdkmanager --licenses >/dev/null \
 && sdkmanager --install "platform-tools" "platforms;${ANDROID_PLATFORM}" "build-tools;${BUILD_TOOLS}" \
      "ndk;${NDK}" "cmake;${CMAKE}" >/dev/null

WORKDIR /work/apps/mobile
