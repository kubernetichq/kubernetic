# Well documented Makefile following: https://www.thapaliya.com/en/writings/well-documented-makefiles/
#
# Builds the UI, embeds it and the seed in the Go binary, and runs it.
# Run `make` (or `make help`) for the targets.

.DEFAULT_GOAL := help

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
BIN     := bin/kubernetic
# A config file to run with, passed to the portal as $CONFIG_FILE: by default
# $KUBERNETIC_PORTAL_CONFIG, so one exported in your shell serves every
# worktree (CONFIG_FILE itself is too generic to export). None runs on the
# binary's built-in defaults.
CONFIG  ?= $(KUBERNETIC_PORTAL_CONFIG)
IMAGE   ?= ghcr.io/kubernetichq/kubernetic:$(VERSION)

UI_DIST   := backend/web/dist
SEED_SRC  := ui/src/seed
SEED_DST  := backend/manifests/seed
# The license notices: what the binary embeds (backend/notices), and the same
# as text, shipped beside it.
NOTICES     := backend/notices/dist/notices.json.gz
NOTICES_TXT := bin/THIRD_PARTY_NOTICES
LDFLAGS   := -s -w -X main.version=$(VERSION)
DIST      := bin/dist
# The desktop app replaces Kubernetic.app (4.x) in place: its name and bundle
# ID (desktop/darwin/Info.plist) are that app's.
APP       := bin/Kubernetic.app
PLATFORMS ?= linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64

##@ General

.PHONY: help
help: ## Display this help
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage:\n  make \033[36m<target>\033[0m\n"} /^[a-zA-Z_0-9-]+:.*?##/ { printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } ' $(MAKEFILE_LIST)

##@ Build

.PHONY: build
build: ui seed notices backend ## Build bin/kubernetic: the UI, seed and license notices embedded in the Go binary

.PHONY: ui-deps
ui-deps: ## Install the UI's dependencies
	pnpm -C ui install --frozen-lockfile

.PHONY: ui
ui: ui-deps ## Build the standalone UI and copy it where the backend embeds it
	pnpm -C ui build
	find $(UI_DIST) -mindepth 1 ! -name .gitkeep -delete
	cp -R ui/dist/. $(UI_DIST)/

.PHONY: seed
seed: ## Copy the seed the fake backend runs on: built-ins to serve, AccessPolicies to install
	find $(SEED_DST) -mindepth 1 ! -name .gitkeep -delete
	cp -R $(SEED_SRC)/. $(SEED_DST)/

# MIT, BSD and Apache ask for their notices in every copy distributed: the
# Go modules of every build (CLI and desktop app, each OS) and the npm
# packages the UI bundles (ui/vite.notices.ts lists them as it builds).
.PHONY: notices
notices: ui ## Make the license notices the binary embeds, and bin/THIRD_PARTY_NOTICES
	cd backend && go run ./notices/gen -ui web/dist/third-party-notices.json -root .. -out notices/dist -text ../$(NOTICES_TXT)

.PHONY: backend
backend: ## Build the Go binary with whatever UI, seed and notices are in place
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o ../$(BIN) ./cmd/kubernetic

.PHONY: dist
dist: ui seed notices ## Cross-compile the release binaries for PLATFORMS into bin/dist, with checksums, license notices and CHANGELOG.md
	rm -rf $(DIST) && mkdir -p $(DIST)
	cd backend && for p in $(PLATFORMS); do \
		os=$${p%/*}; arch=$${p#*/}; ext=; if [ $$os = windows ]; then ext=.exe; fi; \
		CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -trimpath -ldflags "$(LDFLAGS)" \
			-o ../$(DIST)/kubernetic-$$os-$$arch$$ext ./cmd/kubernetic || exit 1; \
	done
	cd $(DIST) && shasum -a 256 kubernetic-* > checksums.txt
	$(MAKE) --no-print-directory license-files DIR=$(DIST) EE=LICENSE-EE
	cd backend && go run ./changelog/cmd released > ../$(DIST)/CHANGELOG.md

# LICENSE, NOTICE, ee/LICENSE (as EE, under DIR) and THIRD_PARTY_NOTICES, to
# ship beside a binary: in a release, the macOS app's Resources, the image.
.PHONY: license-files
license-files:
	mkdir -p "$(DIR)" "$$(dirname "$(DIR)/$(EE)")"
	cp LICENSE NOTICE $(NOTICES_TXT) "$(DIR)/"
	cp ee/LICENSE "$(DIR)/$(EE)"

# The desktop app's CPU architectures: arm64 amd64 makes a universal binary.
DESKTOP_ARCHS ?= $(shell go env GOARCH)
# Its bundle's version: CFBundleShortVersionString takes numbers only.
APP_VERSION := $(firstword $(subst -, ,$(patsubst v%,%,$(VERSION))))

# Kubernetic 4.x's updater, once it has put this app in its place, opens it by
# Contents/Frameworks/Squirrel.framework/Resources/ShipIt: a link to the app's
# own binary, which answers to that name (internal/adapters/selfupdate). The
# framework is itself a link to a folder in Resources: codesign refuses a
# folder in Frameworks that is no real framework.
.PHONY: desktop
desktop: ui seed notices ## Build the desktop app (macOS: bin/Kubernetic.app), with CGO for the system's webview
	cd backend && for arch in $(DESKTOP_ARCHS); do \
		CGO_ENABLED=1 GOARCH=$$arch MACOSX_DEPLOYMENT_TARGET=11.0 go build -tags desktop -trimpath -ldflags "$(LDFLAGS)" \
			-o ../bin/kubernetic-desktop-$$arch ./cmd/kubernetic || exit 1; \
	done
	@if [ "$$(uname)" = Darwin ]; then \
		rm -rf "$(APP)" && mkdir -p "$(APP)/Contents/MacOS" && \
		lipo -create $(foreach a,$(DESKTOP_ARCHS),bin/kubernetic-desktop-$(a)) -output "$(APP)/Contents/MacOS/kubernetic" && \
		sed 's/VERSION/$(APP_VERSION)/g' desktop/darwin/Info.plist > "$(APP)/Contents/Info.plist" && \
		mkdir -p "$(APP)/Contents/Frameworks" "$(APP)/Contents/Resources/Squirrel/Resources" && \
		ln -s ../Resources/Squirrel "$(APP)/Contents/Frameworks/Squirrel.framework" && \
		ln -s ../../../MacOS/kubernetic "$(APP)/Contents/Resources/Squirrel/Resources/ShipIt" && \
		$(MAKE) --no-print-directory mac-icon RESOURCES="$(APP)/Contents/Resources" && \
		$(MAKE) --no-print-directory license-files DIR="$(APP)/Contents/Resources" EE=ee/LICENSE && \
		echo "Built $(APP) ($(DESKTOP_ARCHS))"; \
	fi

# Who signs and notarizes it. Neither is a secret: the certificate's name is in
# every signature, and the profile only names a keychain entry. An API key
# (NOTARY_KEY) goes first, since release.sh prefers a profile.
desktop-release: export MACOS_SIGN_IDENTITY ?= Developer ID Application: Harbur Cloud Solutions S.L. (W97SF6G9ZU)
desktop-release: export NOTARY_PROFILE ?= $(if $(NOTARY_KEY),,kubernetic)
DMG := $(DIST)/Kubernetic-$(patsubst v%,%,$(VERSION)).dmg

.PHONY: desktop-version
desktop-version:
	@[ "$(SKIP_NOTARIZE)" = 1 ] || echo "$(VERSION)" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$$' || { \
		echo "desktop-release: VERSION is $(VERSION), not a release: check out its v* tag, or pass VERSION=vX.Y.Z" >&2; exit 1; }

.PHONY: desktop-release
desktop-release: desktop-version ## Build the universal macOS app, sign, notarize: bin/dist/Kubernetic-<version>.dmg (desktop/darwin/RELEASING.md)
	$(MAKE) desktop DESKTOP_ARCHS="arm64 amd64"
	desktop/darwin/release.sh "$(APP)" "$(DMG)"

# Every desktop app a release carries, in bin/dist, named after its version:
# the macOS .dmg, the Windows .exes, the Linux binaries, and their checksums.
RELEASE_WINDOWS_ARCHS := amd64 arm64
RELEASE_LINUX_ARCHS   := amd64 arm64
REL                   := $(patsubst v%,%,$(VERSION))
DESKTOP_APPS   := $(DMG) \
	$(foreach a,$(RELEASE_WINDOWS_ARCHS),$(DIST)/Kubernetic-$(REL)-windows-$(a).exe) \
	$(foreach a,$(RELEASE_LINUX_ARCHS),$(DIST)/Kubernetic-$(REL)-linux-$(a))
DESKTOP_SUMS   := $(DIST)/Kubernetic-$(REL)-checksums.txt
# What every install reads to learn of a newer version (backend/latest): the
# version, its notes, and each app's URL, SHA-256 and minimum OS.
DESKTOP_LATEST := $(DIST)/latest.json

# The apps for a release are built on a Mac: it holds the certificate the
# macOS app is signed with, and Docker builds the Linux ones (amd64 emulated).
.PHONY: desktop-dist
desktop-dist: desktop-version ## Build every desktop app for VERSION into bin/dist: macOS (signed, notarized), Windows (signed) and Linux, each amd64 and arm64, and latest.json
	$(MAKE) desktop-release
	$(MAKE) desktop-windows-release
	$(MAKE) desktop-linux DESKTOP_LINUX_ARCHS="$(RELEASE_LINUX_ARCHS)"
	mkdir -p $(DIST)
	$(foreach a,$(RELEASE_LINUX_ARCHS),cp bin/Kubernetic-linux-$(a) $(DIST)/Kubernetic-$(REL)-linux-$(a) &&) true
	cd $(DIST) && shasum -a 256 $(notdir $(DESKTOP_APPS)) > $(notdir $(DESKTOP_SUMS))
	cd backend && go run ./latest/cmd make -version "$(VERSION)" -o ../$(DESKTOP_LATEST) $(addprefix ../,$(DESKTOP_APPS))

# CI makes the GitHub Release when the tag is pushed; the apps go on it from
# your Mac. One the Release has already is kept, never replaced: delete it
# from the Release first to replace it.
#
# latest.json goes on after them, only once each app it names is on the Release,
# as built here. An app kept from an earlier run (built again since, so signed
# anew) isn't: delete it from the Release and run this again.
#
# Only then is the Release made GitHub's latest, which the website's downloads
# and every install follow: until then they stay on the version before. One
# older than the latest is left as it is.
.PHONY: desktop-publish
desktop-publish: desktop-version ## Attach the desktop apps desktop-dist made, then latest.json, to its version's GitHub Release, and make it the latest
	@for f in $(DESKTOP_APPS) $(DESKTOP_SUMS) $(DESKTOP_LATEST); do \
		[ -f "$$f" ] || { echo "desktop-publish: no $$f: run make desktop-dist" >&2; exit 1; }; \
	done
	@have=$$(gh release view "$(VERSION)" --json assets --jq '.assets[].name') || exit 1; \
	for f in $(DESKTOP_APPS) $(DESKTOP_SUMS); do \
		if printf '%s\n' "$$have" | grep -qxF "$$(basename "$$f")"; then \
			echo "$(VERSION) has $$(basename "$$f") already: kept"; \
		else \
			gh release upload "$(VERSION)" "$$f" || exit 1; \
		fi; \
	done; \
	gh release view "$(VERSION)" --json assets | (cd backend && go run ./latest/cmd check ../$(DESKTOP_LATEST)) || { \
		echo "desktop-publish: latest.json not attached: delete those apps from the $(VERSION) Release and run make desktop-publish again" >&2; exit 1; }; \
	if printf '%s\n' "$$have" | grep -qxF latest.json; then \
		echo "$(VERSION) has latest.json already: kept"; \
	else \
		gh release upload "$(VERSION)" $(DESKTOP_LATEST) || exit 1; \
	fi; \
	latest=$$(gh release list --limit 100 --json tagName,isLatest --jq '.[] | select(.isLatest) | .tagName') || exit 1; \
	if [ "$$(printf '%s\n' "$$latest" "$(VERSION)" | sort -V | tail -n 1)" = "$(VERSION)" ]; then \
		gh release edit "$(VERSION)" --latest || exit 1; \
	else \
		echo "$(VERSION) is older than $$latest, which stays the latest"; \
	fi

# Wails reaches Windows' webview (WebView2) from pure Go, so this needs no CGO
# and builds on any OS. windowsgui: no console opens with the window. production:
# no DevTools. The .syso is the icon and manifest, which the Go linker picks up
# from the package's directory, so it never outlives the build: the CLI's
# Windows binary must not get it.
DESKTOP_WINDOWS_ARCHS ?= amd64
WINRES := github.com/tc-hib/go-winres@v0.3.3
RSRC   := cmd/kubernetic/rsrc

.PHONY: desktop-windows
desktop-windows: ui seed notices ## Cross-compile the Windows desktop app from any OS: bin/Kubernetic-windows-<arch>.exe
	cd backend && for arch in $(DESKTOP_WINDOWS_ARCHS); do \
		go run $(WINRES) simply --arch $$arch --out $(RSRC) --icon ../desktop/windows/icon.ico --manifest gui \
			--product-name Kubernetic --file-description Kubernetic --original-filename Kubernetic.exe || exit 1; \
		CGO_ENABLED=0 GOOS=windows GOARCH=$$arch go build -tags desktop,production -trimpath -ldflags "$(LDFLAGS) -H windowsgui" \
			-o ../bin/Kubernetic-windows-$$arch.exe ./cmd/kubernetic; \
		status=$$?; rm -f $(RSRC)_windows_*.syso; [ $$status = 0 ] || exit $$status; \
	done

# Who signs it, with Azure Artifact Signing (desktop/windows/RELEASING.md).
# None is a secret: the publisher is in every signature, the rest only name
# where it is; az's sign-in on your Mac is the credential.
desktop-windows-release: export WINDOWS_SIGN_ENDPOINT  ?= neu.codesigning.azure.net
desktop-windows-release: export WINDOWS_SIGN_ACCOUNT   ?= harbur
desktop-windows-release: export WINDOWS_SIGN_PROFILE   ?= kubernetic
desktop-windows-release: export WINDOWS_SIGN_PUBLISHER ?= Harbur Cloud Solutions S.L.U.

.PHONY: desktop-windows-release
desktop-windows-release: desktop-version ## Build the Windows app and sign it: bin/dist/Kubernetic-<version>-windows-<arch>.exe (desktop/windows/RELEASING.md)
	$(MAKE) desktop-windows DESKTOP_WINDOWS_ARCHS="$(RELEASE_WINDOWS_ARCHS)"
	mkdir -p $(DIST)
	$(foreach a,$(RELEASE_WINDOWS_ARCHS),cp bin/Kubernetic-windows-$(a).exe $(DIST)/Kubernetic-$(REL)-windows-$(a).exe &&) true
	desktop/windows/sign.sh $(foreach a,$(RELEASE_WINDOWS_ARCHS),$(DIST)/Kubernetic-$(REL)-windows-$(a).exe)

# Linux's webview is WebKitGTK, reached through CGO (GTK 4, WebKitGTK 6.0), so
# this builds on Linux only, with libgtk-4-dev and libwebkitgtk-6.0-dev; on
# any other OS it builds in a container (desktop/linux/Dockerfile) for the
# container's architecture, emulated if it isn't the machine's. Built on
# Ubuntu 26.04 (whichever release Renovate brings), it runs where its glibc
# (2.43), GTK 4 and WebKitGTK 6.0 are: Ubuntu 26.04, and other distributions
# as recent. Older ones only once a user asks. The icon is the window's
# (desktop_linux.go embeds it), copied in for the build only.
DESKTOP_LINUX_ARCHS ?= $(shell go env GOARCH)
DESKTOP_LINUX_ARCH  ?= $(shell go env GOARCH)
DESKTOP_LINUX_BIN   := bin/Kubernetic-linux-$(DESKTOP_LINUX_ARCH)
LINUX_BUILDER       := kubernetic-desktop-linux-builder
LINUX_ICON          := backend/cmd/kubernetic/icon_linux.png

.PHONY: desktop-linux
desktop-linux: ui seed notices ## Build the Linux desktop app (natively on Linux, else in Docker): bin/Kubernetic-linux-<arch>
	@for arch in $(DESKTOP_LINUX_ARCHS); do \
		if [ "$$(uname)" = Linux ] && [ "$$arch" = "$$(go env GOHOSTARCH)" ]; then \
			$(MAKE) --no-print-directory desktop-linux-binary DESKTOP_LINUX_ARCH=$$arch || exit 1; \
		else \
			docker build --platform linux/$$arch -t $(LINUX_BUILDER):$$arch desktop/linux && \
			docker run --rm --platform linux/$$arch -v "$(CURDIR)":/src -w /src \
				-v kubernetic-desktop-linux-go-$$arch:/root/go -v kubernetic-desktop-linux-cache-$$arch:/root/.cache \
				$(LINUX_BUILDER):$$arch make --no-print-directory desktop-linux-binary VERSION=$(VERSION) DESKTOP_LINUX_ARCH=$$arch || exit 1; \
		fi; \
	done

# What desktop-linux runs on Linux, with the UI, seed and notices in place.
.PHONY: desktop-linux-binary
desktop-linux-binary:
	cp desktop/icon.png $(LINUX_ICON)
	cd backend && CGO_ENABLED=1 go build -tags desktop,production -trimpath -ldflags "$(LDFLAGS)" \
		-o ../$(DESKTOP_LINUX_BIN) ./cmd/kubernetic; \
		status=$$?; rm -f ../$(LINUX_ICON); [ $$status = 0 ] || exit $$status
	@echo "Built $(DESKTOP_LINUX_BIN)"

# The macOS app's icon is desktop/darwin/Kubernetic.icon, an Icon Composer
# file: actool (Xcode 26) compiles it into Assets.car, which macOS 26 draws as
# a native icon (glass, light, dark and tinted), and Kubernetic.icns for older
# macOS. Without Xcode 26, Kubernetic.icns is made from desktop/icon.png, which
# macOS 26 shows shrunk on a gray plate.
.PHONY: mac-icon
mac-icon:
	@mkdir -p "$(RESOURCES)" bin
	@if xcrun actool "$(CURDIR)/desktop/darwin/Kubernetic.icon" --compile "$(abspath $(RESOURCES))" \
			--output-partial-info-plist "$(CURDIR)/bin/icon-partial.plist" --app-icon Kubernetic \
			--enable-on-demand-resources NO --development-region en --target-device mac \
			--minimum-deployment-target 11.0 --platform macosx >/dev/null 2>&1 && \
		[ -f "$(RESOURCES)/Assets.car" ] && [ -f "$(RESOURCES)/Kubernetic.icns" ]; then \
		rm -f bin/icon-partial.plist; \
	else \
		echo "actool from Xcode 26 not found: Kubernetic.icns from desktop/icon.png" >&2; \
		$(MAKE) --no-print-directory icns ICNS="$(RESOURCES)/Kubernetic.icns"; \
	fi

# The Windows app's icon, desktop/windows/icon.ico: its tile fills the square
# as Windows icons do, from icon.svg at 48px and up and from icon-small.svg (a
# bigger mark) at 32px and down. Run after changing either; needs rsvg-convert
# and ImageMagick.
.PHONY: windows-icon
windows-icon:
	@mkdir -p bin/winicon
	@for s in 256 64 48; do rsvg-convert -w $$s -h $$s desktop/windows/icon.svg -o bin/winicon/$$s.png || exit 1; done
	@for s in 32 24 20 16; do rsvg-convert -w $$s -h $$s desktop/windows/icon-small.svg -o bin/winicon/$$s.png || exit 1; done
	@magick $(foreach s,256 64 48 32 24 20 16,bin/winicon/$(s).png) desktop/windows/icon.ico && rm -rf bin/winicon
	@echo "Wrote desktop/windows/icon.ico"

# desktop/icon.png is the app's icon at 1024px, its shape inset on Apple's
# grid (824px): the Linux app's icon, and the macOS one without Xcode 26.
.PHONY: icns
icns:
	@mkdir -p "$$(dirname "$(ICNS)")" bin/icon.iconset
	@for s in 16 32 128 256 512; do \
		sips -z $$s $$s desktop/icon.png --out bin/icon.iconset/icon_$${s}x$${s}.png >/dev/null && \
		sips -z $$((s*2)) $$((s*2)) desktop/icon.png --out bin/icon.iconset/icon_$${s}x$${s}@2x.png >/dev/null || exit 1; \
	done
	@iconutil -c icns bin/icon.iconset -o "$(ICNS)" && rm -rf bin/icon.iconset

.PHONY: embed
embed: ui-deps ## Build the demo package (@kubernetichq/kubernetic-demo) into ui/embed/dist
	pnpm -C ui build:embed
	mkdir -p ui/embed/ee
	cp LICENSE NOTICE ui/embed/
	cp ee/LICENSE ui/embed/ee/LICENSE

.PHONY: docker
docker: ## Build the container image
	docker build --build-arg VERSION=$(VERSION) -t $(IMAGE) .

# The Portal edition's Helm chart, versioned with the app: chart 5.2.0 runs
# image v5.2.0. CI pushes it to ghcr.io on v* tags.
CHART     := charts/kubernetic
CHART_TGZ := $(DIST)/chart/kubernetic-$(patsubst v%,%,$(VERSION)).tgz

.PHONY: chart
chart: ## Package the Helm chart for VERSION (vX.Y.Z) into bin/dist/chart
	helm package $(CHART) --version "$(patsubst v%,%,$(VERSION))" --app-version "$(VERSION)" --destination $(dir $(CHART_TGZ))

.PHONY: clean
clean: ## Remove build outputs
	rm -rf bin ui/dist ui/dist-demo ui/embed/dist
	find $(UI_DIST) $(SEED_DST) backend/notices/dist -mindepth 1 ! -name .gitkeep -delete

##@ Run

.PHONY: run
run: build ## Build, then serve on http://127.0.0.1:8080 with ~/.kube/config
	CONFIG_FILE=$(abspath $(CONFIG)) $(BIN) serve

.PHONY: install-hub
install-hub: seed backend ## Install the CRDs and starting AccessPolicies on the hub
	CONFIG_FILE=$(abspath $(CONFIG)) $(BIN) install

##@ Development

.PHONY: dev
dev: seed ## Backend from source, plus the UI with hot reload on :5173
	@trap 'kill 0' INT TERM EXIT; \
	(cd backend && CONFIG_FILE=$(abspath $(CONFIG)) go run ./cmd/kubernetic serve) & \
	pnpm -C ui dev

.PHONY: dev-backend
dev-backend: seed ## Backend from source only (API on :8080)
	cd backend && CONFIG_FILE=$(abspath $(CONFIG)) go run ./cmd/kubernetic serve

.PHONY: demo
demo: ui-deps ## The UI alone, on the in-memory fake, on :5173
	pnpm -C ui dev:demo

.PHONY: storybook
storybook: ui-deps ## Storybook on :6006
	pnpm -C ui storybook

.PHONY: test
test: seed ## go vet, go test, UI typecheck
	cd backend && go vet ./... && go test ./...
	pnpm -C ui typecheck

.PHONY: chart-test
chart-test: ## Lint the Helm chart, and render it with each of its ci/ values
	for v in $(CHART)/ci/*-values.yaml; do \
		helm lint --strict $(CHART) -f $$v && helm template kubernetic $(CHART) -n kubernetic -f $$v >/dev/null || exit 1; \
	done

# The core never imports ee/: only cmd/kubernetic/ee.go links it, and a build
# with -tags oss leaves it out. That build isn't published, but stays tested.
.PHONY: test-oss
test-oss: seed ## Build and test without ee/ (-tags oss), and check the core never imports it
	cd backend && go vet -tags oss ./cmd/... ./internal/... && go test -tags oss ./cmd/... ./internal/...
	@cd backend && if go list -deps -tags oss ./cmd/kubernetic | grep '/backend/ee/'; then echo "the oss build links ee/" >&2; exit 1; fi
	@cd backend && if go list -f '{{.ImportPath}}: {{join .Imports " "}} {{join .TestImports " "}}' ./internal/... | grep '/backend/ee/'; then echo "the core imports ee/" >&2; exit 1; fi

##@ Release

# Tags HEAD of main, builds the desktop apps while CI builds the rest from the
# tag, waits for CI's GitHub Release, and attaches them (scripts/release.sh).
# Run again after a failure: it goes on from where it stopped. Without
# VERSION on the command line (not git describe's), it asks: a revision, minor
# or major bump of the latest release.
.PHONY: release
release: ## Release from a Mac: ask the version (or VERSION=vX.Y.Z), tag, build every desktop app, wait for CI's Release, attach them
	@scripts/release.sh $(if $(filter command line,$(origin VERSION)),"$(VERSION)")
