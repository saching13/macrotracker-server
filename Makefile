# Everything runs in Docker; Node is not needed on the host.
#   make env     first-time secrets (.env)
#   make up      build and start db + auth + api
#   make admin EMAIL=you@example.com   create the first admin
#   make test    unit + integration tests against throwaway containers
#   make backup-now   a database dump in ./backups now (daily ones happen anyway)
#   make restore-drill   back up, wipe and restore a throwaway stack
#   make e2e     web end-to-end tests (Playwright) against a throwaway stack
#   make usda-foods   rebuild the USDA foods file the MacroTracker app ships, from USDA's own download
#   make web-dev the web app with hot reload on :5173 (needs `make up`)
#   make catalog-media   exercise pictures (free-exercise-db, ~99 MB) into the media volume
#   make catalog-media-local   register your own exercise media (CATALOG_MEDIA_LOCAL_DIR)
#
# Mobile app (apps/mobile, Expo):
#   make mobile-dev      Metro on :8081 for development builds on phones (LAN/tailnet)
#   make mobile-apk-dev  a debug development build APK, built in Docker
#   make mobile-apk      a signed release APK (MT_KEYSTORE=/path/outside/repo.jks …)
#   make mobile-apk-preview  a release APK signed with the debug key (testing, Maestro)
#   make mobile-ios      on the Mac only: a Release build onto a connected iPhone
#   make mobile-export   bundle the JavaScript for Android (a quick "does it build")
#   make mobile-e2e      Maestro flows on an Android phone/emulator, in Docker (MT_E2E_* …)
#   make mobile-emulator a headless Android emulator in Docker (KVM) for mobile-e2e
#   make mobile-adb-pair PAIR=ip:port  pair a phone's wireless debugging for mobile-e2e
#   make mobile-e2e-ios  on the Mac only: Maestro flows on the iOS simulator
#
# MacroTracker app (apps/mobile-macro, Expo), the same way:
#   make macro-dev       Metro on :8082 (Fitness's is on :8081, so both can run)
#   make macro-export    bundle the JavaScript for Android and iOS
#   make macro-ios       on the Mac only: a Release build with Apple Health onto a connected iPhone
#   make macro-apk-preview  a release APK signed with the debug key
#   make macro-e2e       Maestro flows on an Android phone/emulator, in Docker (MT_E2E_* …, FLOWS=…)
#   make macro-e2e-ios   on the Mac only: Maestro flows on the iOS simulator (MT_E2E_* …)

DC    := docker compose
TEST  := docker compose -p mt-test --env-file .env.test
TOOLS := $(TEST) run --rm node

.PHONY: help env up down logs ps admin shell install lint typecheck format \
        test test-unit test-int test-reset gen-migration gen-openapi check-openapi build \
        gen-api gen-tokens golden-fitness usda-foods e2e web-dev backup-now restore-drill \
        mobile-dev mobile-export mobile-doctor mobile-android-image mobile-apk-dev mobile-apk \
        mobile-apk-preview mobile-ios mobile-maestro-image mobile-e2e mobile-emulator \
        mobile-emulator-logs mobile-emulator-stop mobile-e2e-ios mobile-adb-pair \
        catalog-media catalog-media-local catalog-media-manifest \
        macro-dev macro-export macro-ios macro-apk-preview macro-e2e macro-e2e-ios

help:
	@grep -E '^#' Makefile | sed 's/^# \{0,1\}//'

env:
	docker run --rm -v "$(CURDIR)":/w -w /w node:26-alpine node scripts/gen-env.mjs .env

up:
	mkdir -p backups
	$(DC) up -d --build --wait

down:
	$(DC) down

logs:
	$(DC) logs -f --tail=100

ps:
	$(DC) ps

# Prints an invite link that sets the admin's password.
admin:
	@test -n "$(EMAIL)" || (echo "usage: make admin EMAIL=you@example.com [NAME='Your Name']" && exit 2)
	$(DC) exec api node dist/cli/create-admin.js --email "$(EMAIL)" $(if $(NAME),--name "$(NAME)")

shell:
	$(TOOLS) sh

install:
	$(TOOLS) pnpm install --frozen-lockfile

lint: install
	$(TOOLS) sh -c 'pnpm lint && pnpm format:check'

typecheck: install
	$(TOOLS) pnpm typecheck

format: install
	$(TOOLS) pnpm format

test-unit: install
	$(TOOLS) pnpm test:unit

test-int: install
	$(TEST) up -d --wait db auth
	$(TOOLS) pnpm test:int

test: test-unit test-int

# Throws away the test database (e.g. after editing docker/db/roles.sql).
test-reset:
	$(TEST) down -v

# Usage: make gen-migration [NAME=add_x] [CUSTOM=1]
gen-migration: install
	$(TOOLS) sh -c 'cd apps/api && pnpm exec drizzle-kit generate $(if $(NAME),--name $(NAME)) $(if $(CUSTOM),--custom)'

# The OpenAPI document, then the typed client from it (packages/api-client,
# used by the web and mobile apps).
gen-openapi: install
	$(TOOLS) pnpm gen:openapi
	$(MAKE) --no-print-directory gen-api

gen-api: install
	$(TOOLS) pnpm --filter @macrotracker/api-client gen:api

# Fails if openapi.json (or the client) is out of date with the routes.
check-openapi: gen-openapi
	git diff --exit-code openapi.json packages/api-client/src/schema.d.ts

# apps/web/src/tokens.css from packages/design-tokens (a unit test fails when stale).
gen-tokens: install
	$(TOOLS) pnpm --filter @macrotracker/design-tokens gen:css

# Rewrites fixtures/fitness/{stats,progression,schedule}/expected.json from input.json after a deliberate
# change to the shared fitness statistics, progression or schedule; review the diff and commit it with the change.
golden-fitness: install
	$(TEST) run --rm -e UPDATE_GOLDEN=1 node sh -c 'cd packages/shared && pnpm exec vitest run test/fitness-golden.test.ts test/fitness-plan-golden.test.ts'

# apps/mobile-macro/assets/usda_foods.sqlite and its manifest (scripts/usda). The 13 MB download (public domain)
# stays in the container; the build refuses any file but the one it was written for.
USDA_URL := https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2018-04.zip
usda-foods:
	$(TEST) run --rm --no-deps node sh -c 'wget -q -O /tmp/usda.zip $(USDA_URL) && \
	  node scripts/usda/build.ts /tmp/usda.zip apps/mobile-macro/assets/usda_foods.sqlite'

build: install
	$(TOOLS) pnpm build
	$(DC) build api

e2e: install
	scripts/e2e.sh

# Proxies /v1, /macro and /oauth to the API that `make up` runs on the host.
web-dev: install
	$(TEST) run --rm -p 127.0.0.1:5173:5173 -e API_URL=http://host.docker.internal:8080 \
	  node sh -c 'cd apps/web && pnpm dev'

backup-now:
	$(DC) exec -T backup /backup.sh now

restore-drill:
	scripts/restore-drill.sh

# ── Exercise media (docs/fitness-server-plan.md, "Exercise media") ──
# Files go into the stack's fit-catalog-media volume (the api reads it; backups leave it out) and show up
# in the catalog within seconds, no restart. `make catalog-media` fetches free-exercise-db's pictures
# (public domain) at the pinned commit and checks each against
# fixtures/fitness/free-exercise-db/media-manifest.json; run it again any time (VERIFY=1 re-hashes what's
# there). `make catalog-media-local` registers your own files from CATALOG_MEDIA_LOCAL_DIR (you need the
# rights to them): <catalog id>/<start|end|demo>.<jpg|png|webp|gif|mp4|webm>, plus an optional
# manifest.json. `make catalog-media-manifest` rewrites the manifest (after changing the pin).
CATALOG_MEDIA_LOCAL_DIR ?= catalog-media-local
MEDIA_TSX := cd apps/api && pnpm exec tsx --conditions=development scripts/catalog-media.ts

catalog-media: install
	$(DC) run --rm --no-deps node sh -c '$(MEDIA_TSX) fetch /data/catalog-media $(if $(VERIFY),--verify)'

catalog-media-local: install
	@test -d "$(CATALOG_MEDIA_LOCAL_DIR)" || (echo "no $(CATALOG_MEDIA_LOCAL_DIR)/ (set CATALOG_MEDIA_LOCAL_DIR)" && exit 2)
	$(DC) run --rm --no-deps -v "$(abspath $(CATALOG_MEDIA_LOCAL_DIR))":/local-media:ro node \
	  sh -c '$(MEDIA_TSX) local /local-media /data/catalog-media'

catalog-media-manifest: install
	$(TOOLS) sh -c '$(MEDIA_TSX) manifest ../../fixtures/fitness/free-exercise-db/media-manifest.json'

# ── Mobile app (apps/mobile) ──

# Metro for development builds. Phones load the bundle from this machine, so
# the port is published on MOBILE_HOST only and Metro advertises MOBILE_HOST
# (default: this machine's tailnet IPv4, else its first LAN address) instead
# of the container's own address.
mobile-dev: install
	host="$(MOBILE_HOST)"; host="$${host:-$$(tailscale ip -4 2>/dev/null | head -1)}"; \
	host="$${host:-$$(hostname -I | awk '{print $$1}')}"; echo "Metro at http://$$host:8081"; \
	$(TEST) run --rm -p "$$host:8081:8081" -e REACT_NATIVE_PACKAGER_HOSTNAME="$$host" -e EXPO_NO_TELEMETRY=1 \
	  node sh -c 'cd apps/mobile && pnpm exec expo start --dev-client --host lan --port 8081'

mobile-export: install
	$(TOOLS) sh -c 'cd apps/mobile && EXPO_NO_TELEMETRY=1 pnpm exec expo export --platform android --output-dir dist'

mobile-doctor: install
	$(TOOLS) sh -c 'cd apps/mobile && pnpm dlx expo-doctor@1.21.9'

# Android builds: JDK + Android SDK image (docker/mobile-android). The repo is
# mounted with the node_modules `make install` made; Gradle's cache is a volume.
ANDROID_IMAGE := macrotracker/mobile-android
# Gradle's, like the node service's (compose.yaml), so a build can't take the memory other services need.
MT_BUILD_MEMORY ?= 9g
ANDROID_RUN   := docker run --rm --memory $(MT_BUILD_MEMORY) --memory-swap $(MT_BUILD_MEMORY) -v "$(CURDIR)":/work -v mt-gradle:/gradle -w /work/apps/mobile

# Release numbering (app.config.ts): the build number (Android versionCode,
# iOS buildNumber) is HEAD's commit count, so it only goes up along main; the
# short commit shows under Settings › About. Computed here on the host: the
# containers may not see the repository's .git (worktrees point outside it).
# A branch's count can exceed a later main's, and Android refuses to install
# a lower versionCode over it, so `make mobile-apk` refuses a HEAD that isn't
# on main unless MT_ALLOW_BRANCH_BUILD=1 or MT_BUILD_NUMBER is set by hand
# (docs/mobile-install.md). Previews and development builds aren't checked.
MT_BUILD_NUMBER_SET := $(origin MT_BUILD_NUMBER)
MT_BUILD_NUMBER ?= $(shell git rev-list --count HEAD 2>/dev/null || echo 1)
MT_GIT_COMMIT   ?= $(shell git rev-parse --short=10 HEAD 2>/dev/null)
RELEASE_ENV   := -e MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) -e MT_GIT_COMMIT=$(MT_GIT_COMMIT)

mobile-android-image:
	docker build -t $(ANDROID_IMAGE) docker/mobile-android

# A debug development build (expo-dev-client): install it once with
# `adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`,
# then `make mobile-dev` serves the JavaScript.
mobile-apk-dev: install mobile-android-image
	$(ANDROID_RUN) $(ANDROID_IMAGE) sh -c \
	  'node_modules/.bin/expo prebuild --platform android --no-install && cd android && ./gradlew --no-daemon assembleDebug'
	@echo "APK: apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk"

# A signed release build with Expo's template defaults: the JavaScript bundled
# in as Hermes bytecode, R8 shrinking the Java/Kotlin code (the template's
# keep rules), resources not shrunk, all four ABIs. The keystore stays outside the repo
# and is mounted read-only; the passwords reach Gradle as ORG_GRADLE_PROJECT_*
# environment variables (`env` execs Gradle at once), never as -P arguments:
#   MT_KEYSTORE=~/keys/mt-release.jks MT_KEY_ALIAS=mt \
#   MT_KEYSTORE_PASSWORD=… MT_KEY_PASSWORD=… make mobile-apk
# `prebuild --clean` regenerates android/ so nothing from a dev build lingers.
mobile-apk: install mobile-android-image
	@test -n "$(MT_KEYSTORE)" -a -f "$(MT_KEYSTORE)" || (echo "set MT_KEYSTORE to a keystore file outside the repo" && exit 2)
	@if [ "$(MT_BUILD_NUMBER_SET)" = undefined ] && [ "$$MT_ALLOW_BRANCH_BUILD" != 1 ] && \
	  ! git merge-base --is-ancestor HEAD origin/main 2>/dev/null && \
	  ! git merge-base --is-ancestor HEAD main 2>/dev/null; then \
	  echo "HEAD isn't on main/origin/main: its build number ($(MT_BUILD_NUMBER), the commit count) may" ; \
	  echo "be higher than main's next one, and phones won't install a lower one over it." ; \
	  echo "Build from main, set MT_BUILD_NUMBER, or MT_ALLOW_BRANCH_BUILD=1 (docs/mobile-install.md)." ; \
	  exit 2; \
	fi
	@test -n "$$MT_KEYSTORE_PASSWORD" -a -n "$$MT_KEY_ALIAS" -a -n "$$MT_KEY_PASSWORD" || \
	  (echo "set MT_KEYSTORE_PASSWORD, MT_KEY_ALIAS and MT_KEY_PASSWORD" && exit 2)
	$(ANDROID_RUN) -v "$(abspath $(MT_KEYSTORE))":/keystore/release.jks:ro $(RELEASE_ENV) \
	  -e MT_KEYSTORE_PASSWORD -e MT_KEY_ALIAS -e MT_KEY_PASSWORD $(ANDROID_IMAGE) sh -c \
	  'node_modules/.bin/expo prebuild --platform android --no-install --clean && cd android && \
	    exec env "ORG_GRADLE_PROJECT_android.injected.signing.store.password=$$MT_KEYSTORE_PASSWORD" \
	      "ORG_GRADLE_PROJECT_android.injected.signing.key.password=$$MT_KEY_PASSWORD" \
	      ./gradlew --no-daemon assembleRelease \
	      -Pandroid.injected.signing.store.file=/keystore/release.jks \
	      -Pandroid.injected.signing.key.alias="$$MT_KEY_ALIAS"'
	@echo "APK: apps/mobile/android/app/build/outputs/apk/release/app-release.apk (build $(MT_BUILD_NUMBER))"

# The same release build signed with the template's public debug key: for
# trying a release build and for the Maestro flows, never for handing out
# (anyone can sign an "update" with that key). Android won't update one with
# the other: `adb uninstall com.macrotracker.fitness` when switching.
mobile-apk-preview: install mobile-android-image
	$(ANDROID_RUN) $(RELEASE_ENV) $(ANDROID_IMAGE) sh -c \
	  'node_modules/.bin/expo prebuild --platform android --no-install --clean && cd android && \
	    ./gradlew --no-daemon assembleRelease'
	@echo "APK: apps/mobile/android/app/build/outputs/apk/release/app-release.apk (debug-signed, build $(MT_BUILD_NUMBER))"

# iOS builds need Xcode, so this runs on the Mac host: the one exception to
# Docker-only for builds. It installs a Release build on the connected
# iPhone (pnpm install on the Mac first). Signing uses the Apple ID picked in
# Xcode (docs/mobile-install.md). `prebuild --clean` regenerates ios/ first,
# like mobile-apk, so the build number reaches Info.plist
# (`expo run:ios` alone reuses an existing ios/ as it is). It also resets
# anything changed by hand in ios/, the signing team included.
mobile-ios:
	cd apps/mobile && MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) MT_GIT_COMMIT=$(MT_GIT_COMMIT) \
	  npx expo prebuild --platform ios --no-install --clean && \
	  MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) MT_GIT_COMMIT=$(MT_GIT_COMMIT) \
	  npx expo run:ios --configuration Release --device

# Maestro end-to-end flows (apps/mobile/.maestro) against the app installed on
# an Android phone or emulator; a release build, so no Metro
# (`make mobile-apk-preview`). Maestro and adb run in Docker (docker/maestro),
# with --network host so the seed script reaches MT_E2E_SERVER as this machine
# does. The device, by ADB_CONNECT:
#   unset       a phone on USB: the container's adb server uses /dev/bus/usb
#               (privileged)
#   host:port   a phone with wireless debugging (`make mobile-adb-pair` once),
#               or an emulator elsewhere
#   emulator    the emulator from `make mobile-emulator`
# The container's adb server is on the host's 127.0.0.1:5037 (Maestro only uses
# that port), so it stops if a host adb server is running: `adb kill-server`.
# An MT_E2E_SERVER on 127.0.0.1 or localhost (a local `make up`) is forwarded
# to the device with `adb reverse`, so the app reaches it at the same URL; the
# android-only (airplane mode) flow is then skipped with a warning, since adb
# reverse keeps working offline.
# MT_E2E_DEVICE=<serial> picks one of several; MT_E2E_APK=<path under
# apps/mobile> installs that APK first. Can't run in CI here (no device). Use a
# throwaway account: the flows seed and change its data. The password reaches
# the container by name only (`-e MT_E2E_PASSWORD`) and Maestro as an
# environment variable, so no command line shows it, but Maestro's logs do.
# Reports and logs: apps/mobile/.maestro-out (gitignored, owned by you).
#   MT_E2E_SERVER=http://100.64.0.7:8080 MT_E2E_EMAIL=e2e@example.com \
#   MT_E2E_PASSWORD=… make mobile-e2e
# The ordered suite (config.yaml's flowsOrder) runs first and always; then each
# extra tag not in MAESTRO_EXCLUDE (android-only, pending) runs as its own
# pass, so a skipped flow never cuts the ordered sequence short.
MAESTRO_IMAGE  := macrotracker/maestro
EMULATOR_IMAGE := macrotracker/mobile-emulator
E2E_OUT        := apps/mobile/.maestro-out
MAESTRO_EXCLUDE ?= pending
E2E_EXTRA_TAGS  := android-only pending
comma := ,
e2e_passes = $(filter-out $(subst $(comma), ,$(1)),$(E2E_EXTRA_TAGS))
E2E_CHECK := @test -n "$$MT_E2E_SERVER" -a -n "$$MT_E2E_EMAIL" -a -n "$$MT_E2E_PASSWORD" || \
  (echo "set MT_E2E_SERVER, MT_E2E_EMAIL and MT_E2E_PASSWORD (a throwaway account)" && exit 2)

# Creates the output directory too: one Docker makes for a bind mount is root's.
MAESTRO_BUILD := mkdir -p $(E2E_OUT) && docker build -q -t $(MAESTRO_IMAGE) docker/maestro >/dev/null

mobile-maestro-image:
	@$(MAESTRO_BUILD)

mobile-e2e:
	$(E2E_CHECK)
	@$(MAESTRO_BUILD)
	docker run --rm --init $$(test -t 1 && echo -t) --network host \
	  $(if $(ADB_CONNECT),,--privileged -v /dev/bus/usb:/dev/bus/usb) \
	  -v "$(CURDIR)/apps/mobile":/work:ro -v "$(CURDIR)/$(E2E_OUT)":/out \
	  -e HOST_UID=$$(id -u) -e HOST_GID=$$(id -g) \
	  -e MT_E2E_SERVER -e MT_E2E_EMAIL -e MT_E2E_PASSWORD -e ADB_CONNECT -e ADB_WAIT \
	  -e MT_E2E_DEVICE -e MT_E2E_APK \
	  -e E2E_EXTRA_TAGS="$(E2E_EXTRA_TAGS)" -e E2E_EXTRA_RUN="$(call e2e_passes,$(MAESTRO_EXCLUDE))" \
	  $(MAESTRO_IMAGE) run-e2e

# Pairs a phone for wireless debugging (Android 11 and later), once: Developer
# options › Wireless debugging › Pair device with pairing code, then
# `make mobile-adb-pair PAIR=<the IP address and port shown there>` and type
# the code. The key stays in apps/mobile/.maestro-out/.android, owned by you.
mobile-adb-pair:
	@test -n "$(PAIR)" || (echo "usage: make mobile-adb-pair PAIR=ip:port (the pairing port, not the connect port)" && exit 2)
	@$(MAESTRO_BUILD)
	docker run --rm -it --init --network host --user $$(id -u):$$(id -g) \
	  -v "$(CURDIR)/$(E2E_OUT)":/out $(MAESTRO_IMAGE) adb-pair "$(PAIR)"

# A headless Android 15 emulator in Docker for `make mobile-e2e` without a
# phone (docker/mobile-emulator). Needs KVM (/dev/kvm) on a Linux host. It
# runs in the background with --network host (adb on 127.0.0.1:5555 only);
# a local `make up` is MT_E2E_SERVER=http://127.0.0.1:8080 (see mobile-e2e).
# The AVD is the mt-avd volume. Running it again while it runs does nothing;
# a stopped leftover container is replaced. mobile-emulator-stop gives the
# emulator 60 seconds to shut down cleanly.
#   make mobile-emulator && make mobile-apk-preview
#   ADB_CONNECT=emulator MT_E2E_APK=android/app/build/outputs/apk/release/app-release.apk \
#   MT_E2E_SERVER=http://127.0.0.1:8080 MT_E2E_EMAIL=… MT_E2E_PASSWORD=… make mobile-e2e
mobile-emulator:
	@test -c /dev/kvm || (echo "mobile-emulator needs KVM and /dev/kvm is missing: turn on virtualization (VT-x/AMD-V) in the firmware and load kvm_intel or kvm_amd, or use a phone (docs/mobile-install.md)" && exit 2)
	@if [ "$$(docker inspect -f '{{.State.Running}}' mt-emulator 2>/dev/null)" = true ]; then \
	  echo "mt-emulator is already running: make mobile-emulator-logs, or make mobile-emulator-stop first"; exit 0; \
	fi; \
	docker container rm -f mt-emulator >/dev/null 2>&1; \
	docker build -q -t $(EMULATOR_IMAGE) docker/mobile-emulator >/dev/null && \
	docker run -d --rm --init --stop-timeout 60 --name mt-emulator --network host --device /dev/kvm \
	  --memory 6g --memory-swap 6g \
	  -v mt-avd:/avd $(EMULATOR_IMAGE) >/dev/null && \
	echo "Booting (a minute or two: make mobile-emulator-logs). Then ADB_CONNECT=emulator make mobile-e2e"

mobile-emulator-logs:
	docker logs -f mt-emulator

mobile-emulator-stop:
	docker stop -t 60 mt-emulator

# The flows on an iOS simulator: Maestro drives it through Xcode's tools, so
# this runs on the Mac host (like mobile-ios; the one exception to Docker for
# the e2e flows), with Maestro installed there (docs/mobile-install.md). iOS
# has no airplane-mode command, so android-only flows never run. A Release
# build must be on the booted simulator.
mobile-e2e-ios:
	@test "$$(uname -s)" = Darwin || \
	  (echo "mobile-e2e-ios needs a Mac with Xcode (the iOS simulator). For Android, in Docker: make mobile-e2e" && exit 2)
	@command -v maestro >/dev/null || (echo "install Maestro first: docs/mobile-install.md#end-to-end-tests" && exit 2)
	$(E2E_CHECK)
	cd apps/mobile && export MAESTRO_MT_PASSWORD="$$MT_E2E_PASSWORD" && \
	  maestro test --platform ios --exclude-tags="$(subst $(eval) ,$(comma),$(E2E_EXTRA_TAGS))" \
	    -e MT_SERVER="$$MT_E2E_SERVER" -e MT_EMAIL="$$MT_E2E_EMAIL" .maestro && \
	  for tag in $(call e2e_passes,$(MAESTRO_EXCLUDE) android-only); do \
	    maestro test --platform ios --include-tags="$$tag" \
	      -e MT_SERVER="$$MT_E2E_SERVER" -e MT_EMAIL="$$MT_E2E_EMAIL" .maestro || exit 1; \
	  done

# ── MacroTracker app (apps/mobile-macro) ──
# The same steps as Fitness's targets above, whose comments explain them. Both
# apps can be on one phone, and both Metros can run at once.

macro-dev: install
	host="$(MOBILE_HOST)"; host="$${host:-$$(tailscale ip -4 2>/dev/null | head -1)}"; \
	host="$${host:-$$(hostname -I | awk '{print $$1}')}"; echo "Metro at http://$$host:8082"; \
	$(TEST) run --rm -p "$$host:8082:8082" -e REACT_NATIVE_PACKAGER_HOSTNAME="$$host" -e EXPO_NO_TELEMETRY=1 \
	  node sh -c 'cd apps/mobile-macro && pnpm exec expo start --dev-client --host lan --port 8082'

macro-export: install
	$(TOOLS) sh -c 'cd apps/mobile-macro && export EXPO_NO_TELEMETRY=1 && pnpm export:android && pnpm export:ios'

macro-apk-preview: install mobile-android-image
	$(ANDROID_RUN) -w /work/apps/mobile-macro $(RELEASE_ENV) $(ANDROID_IMAGE) sh -c \
	  'node_modules/.bin/expo prebuild --platform android --no-install --clean && cd android && \
	    ./gradlew --no-daemon assembleRelease'
	@echo "APK: apps/mobile-macro/android/app/build/outputs/apk/release/app-release.apk (debug-signed, build $(MT_BUILD_NUMBER))"

# With Apple Health (MT_HEALTH=1), which only an app signed by Xcode can have.
macro-ios:
	cd apps/mobile-macro && export MT_HEALTH=1 MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) MT_GIT_COMMIT=$(MT_GIT_COMMIT) && \
	  npx expo prebuild --platform ios --no-install --clean && \
	  npx expo run:ios --configuration Release --device

# apps/mobile-macro/.maestro on an Android phone or `make mobile-emulator`, in
# Docker: mobile-e2e's variables (MT_E2E_APK is relative to apps/mobile-macro).
# FLOWS="sign-in weigh-in" runs only those, in that order.
MACRO_E2E_OUT := apps/mobile-macro/.maestro-out
macro-e2e:
	$(E2E_CHECK)
	@mkdir -p $(MACRO_E2E_OUT) && docker build -q -t $(MAESTRO_IMAGE) docker/maestro >/dev/null
	docker run --rm --init $$(test -t 1 && echo -t) --network host \
	  $(if $(ADB_CONNECT),,--privileged -v /dev/bus/usb:/dev/bus/usb) \
	  -v "$(CURDIR)/apps/mobile-macro":/work:ro -v "$(CURDIR)/$(MACRO_E2E_OUT)":/out \
	  -e HOST_UID=$$(id -u) -e HOST_GID=$$(id -g) -e APP_ID=com.macrotracker.macro -e E2E_FLOWS="$(FLOWS)" \
	  -e MT_E2E_SERVER -e MT_E2E_EMAIL -e MT_E2E_PASSWORD -e ADB_CONNECT -e ADB_WAIT \
	  -e MT_E2E_DEVICE -e MT_E2E_APK \
	  $(MAESTRO_IMAGE) run-e2e

# apps/mobile-macro/.maestro against a Release build on the booted simulator,
# on the Mac (see mobile-e2e-ios). With several simulators booted, pick one
# with MT_E2E_DEVICE=<udid>.
macro-e2e-ios:
	@test "$$(uname -s)" = Darwin || \
	  (echo "macro-e2e-ios needs a Mac with Xcode (the iOS simulator)" && exit 2)
	@command -v maestro >/dev/null || (echo "install Maestro first: docs/mobile-install.md#end-to-end-tests" && exit 2)
	$(E2E_CHECK)
	cd apps/mobile-macro && export MAESTRO_MT_PASSWORD="$$MT_E2E_PASSWORD" && \
	  maestro $(if $(MT_E2E_DEVICE),--device "$(MT_E2E_DEVICE)") test --platform ios \
	    -e MT_SERVER="$$MT_E2E_SERVER" -e MT_EMAIL="$$MT_E2E_EMAIL" .maestro
