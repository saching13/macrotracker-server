# Everything runs in Docker; Node is not needed on the host.
#   make env     first-time secrets (.env)
#   make up      build and start db + auth + api
#   make admin EMAIL=you@example.com   create the first admin
#   make test    unit + integration tests against throwaway containers
#   make backup-now   a database dump in ./backups now (daily ones happen anyway)
#   make restore-drill   back up, wipe and restore a throwaway stack
#   make e2e     web end-to-end tests (Playwright) against a throwaway stack
#   make web-dev the web app with hot reload on :5173 (needs `make up`)
#
# Mobile app (apps/mobile, Expo):
#   make mobile-dev      Metro on :8081 for development builds on phones (LAN/tailnet)
#   make mobile-apk-dev  a debug development build APK, built in Docker
#   make mobile-apk      a signed release APK (MT_KEYSTORE=/path/outside/repo.jks …)
#   make mobile-apk-preview  a release APK signed with the debug key (testing, Maestro)
#   make mobile-ios      on the Mac only: a Release build onto a connected iPhone
#   make mobile-export   bundle the JavaScript for Android (a quick "does it build")
#   make mobile-e2e      Maestro flows on a connected phone/emulator (host; MT_E2E_* …)

DC    := docker compose
TEST  := docker compose -p mt-test --env-file .env.test
TOOLS := $(TEST) run --rm node

.PHONY: help env up down logs ps admin shell install lint typecheck format \
        test test-unit test-int test-reset gen-migration gen-openapi check-openapi build \
        gen-api gen-tokens golden-fitness e2e web-dev backup-now restore-drill \
        mobile-dev mobile-export mobile-doctor mobile-android-image mobile-apk-dev mobile-apk \
        mobile-apk-preview mobile-ios mobile-e2e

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
ANDROID_RUN   := docker run --rm -v "$(CURDIR)":/work -v mt-gradle:/gradle -w /work/apps/mobile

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
RELEASE_ENV   := -e MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) -e MT_GIT_COMMIT=$(MT_GIT_COMMIT) -e MT_HTTP_HOSTS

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
# like mobile-apk, so the build number and MT_HTTP_HOSTS reach Info.plist
# (`expo run:ios` alone reuses an existing ios/ as it is). It also resets
# anything changed by hand in ios/, the signing team included.
mobile-ios:
	cd apps/mobile && MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) MT_GIT_COMMIT=$(MT_GIT_COMMIT) \
	  npx expo prebuild --platform ios --no-install --clean && \
	  MT_BUILD_NUMBER=$(MT_BUILD_NUMBER) MT_GIT_COMMIT=$(MT_GIT_COMMIT) \
	  npx expo run:ios --configuration Release --device

# Maestro end-to-end flows (apps/mobile/.maestro) against the app installed on
# a connected phone, emulator or simulator; a release build, so no Metro
# (`make mobile-apk-preview`). Maestro drives the device through adb / the iOS
# simulator, so it runs on the host like `make mobile-ios`, and can't run in
# CI here. Use a throwaway account: the flows seed and change its data, and
# the password shows in Maestro's logs and the process list.
#   MT_E2E_SERVER=http://100.64.0.7:8080 MT_E2E_EMAIL=e2e@example.com \
#   MT_E2E_PASSWORD=… make mobile-e2e
# The ordered suite (config.yaml's flowsOrder) runs first and always; then each
# extra tag not in MAESTRO_EXCLUDE (android-only, pending) runs as its own
# pass, so a skipped flow never cuts the ordered sequence short.
# iOS has no airplane-mode command: MAESTRO_EXCLUDE=pending,android-only.
MAESTRO_EXCLUDE ?= pending
E2E_EXTRA_TAGS  := android-only pending
comma := ,
E2E_EXTRA_RUN   := $(filter-out $(subst $(comma), ,$(MAESTRO_EXCLUDE)),$(E2E_EXTRA_TAGS))
E2E_ENV         := -e MT_SERVER="$$MT_E2E_SERVER" -e MT_EMAIL="$$MT_E2E_EMAIL" -e MT_PASSWORD="$$MT_E2E_PASSWORD"
mobile-e2e:
	@command -v maestro >/dev/null || (echo "install Maestro first: docs/mobile-install.md#end-to-end-tests" && exit 2)
	@test -n "$$MT_E2E_SERVER" -a -n "$$MT_E2E_EMAIL" -a -n "$$MT_E2E_PASSWORD" || \
	  (echo "set MT_E2E_SERVER, MT_E2E_EMAIL and MT_E2E_PASSWORD (a throwaway account)" && exit 2)
	cd apps/mobile && maestro test --exclude-tags="$(subst $(eval) ,$(comma),$(E2E_EXTRA_TAGS))" $(E2E_ENV) .maestro
	cd apps/mobile && for tag in $(E2E_EXTRA_RUN); do \
	  maestro test --include-tags="$$tag" $(E2E_ENV) .maestro || exit 1; \
	done
