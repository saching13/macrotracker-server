# syntax=docker/dockerfile:1
# A headless Android emulator for the Maestro flows without a phone
# (make mobile-emulator). Needs KVM on the host (/dev/kvm): x86_64 Android runs
# at near-native speed with it and is far too slow without it. Software
# rendering (SwiftShader), no window, no audio. The AVD lives in the mt-avd
# volume, so the installed app and its data survive a restart.
# The same command-line tools as docker/mobile-android; Android 15 with Google
# APIs (adb can run as root there, which Maestro's airplane-mode command needs).

FROM eclipse-temurin:17-jre-noble
ARG CMDLINE_TOOLS=13114758
ARG SYSTEM_IMAGE="system-images;android-35;google_apis;x86_64"

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    ANDROID_AVD_HOME=/avd \
    SYSTEM_IMAGE=${SYSTEM_IMAGE}
ENV PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH

# The emulator's shared libraries for a headless run.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl unzip ca-certificates libpulse0 libnss3 libxcomposite1 \
      libxcursor1 libxdamage1 libxi6 libxtst6 libxkbfile1 libgl1 libegl1 libdbus-1-3 libbsd0 \
 && rm -rf /var/lib/apt/lists/*

RUN mkdir -p $ANDROID_HOME/cmdline-tools \
 && curl -fsSL -o /tmp/tools.zip "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS}_latest.zip" \
 && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools \
 && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
 && rm /tmp/tools.zip \
 && yes | sdkmanager --licenses >/dev/null \
 && sdkmanager --install "platform-tools" "emulator" "${SYSTEM_IMAGE}" >/dev/null

COPY start-emulator.sh /usr/local/bin/start-emulator
CMD ["start-emulator"]
