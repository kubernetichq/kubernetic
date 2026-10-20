# Well documented Makefile following: https://www.thapaliya.com/en/writings/well-documented-makefiles/
#
# Builds the UI, embeds it and the seed in the Go binary, and runs it.
# Run `make` (or `make help`) for the targets.

.DEFAULT_GOAL := help

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
BIN     := bin/kubernetic-portal
# A config file to run with, passed to the portal as $CONFIG_FILE: by default
# $KUBERNETIC_PORTAL_CONFIG, so one exported in your shell serves every
# worktree (CONFIG_FILE itself is too generic to export). None runs on the
# binary's built-in defaults.
CONFIG  ?= $(KUBERNETIC_PORTAL_CONFIG)
IMAGE   ?= ghcr.io/harbur/kubernetic-portal:$(VERSION)

UI_DIST   := backend/web/dist
SEED_SRC  := ui/src/seed
SEED_DST  := backend/manifests/seed
LDFLAGS   := -s -w -X main.version=$(VERSION)
DIST      := bin/dist
APP       := bin/Kubernetic Portal.app
PLATFORMS ?= linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64

##@ General

.PHONY: help
help: ## Display this help
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage:\n  make \033[36m<target>\033[0m\n"} /^[a-zA-Z_0-9-]+:.*?##/ { printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } ' $(MAKEFILE_LIST)

##@ Build

.PHONY: build
build: ui seed backend ## Build bin/kubernetic-portal: the UI and seed embedded in the Go binary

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
	cp $(SEED_SRC)/*.yaml $(SEED_DST)/

.PHONY: backend
backend: ## Build the Go binary with whatever UI and seed are in place
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o ../$(BIN) ./cmd/kubernetic-portal

.PHONY: dist
dist: ui seed ## Cross-compile the release binaries for PLATFORMS into bin/dist, with checksums
	rm -rf $(DIST) && mkdir -p $(DIST)
	cd backend && for p in $(PLATFORMS); do \
		os=$${p%/*}; arch=$${p#*/}; ext=; if [ $$os = windows ]; then ext=.exe; fi; \
		CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -trimpath -ldflags "$(LDFLAGS)" \
			-o ../$(DIST)/kubernetic-portal-$$os-$$arch$$ext ./cmd/kubernetic-portal || exit 1; \
	done
	cd $(DIST) && shasum -a 256 kubernetic-portal-* > checksums.txt

.PHONY: desktop
desktop: ui seed ## Build the desktop app (macOS: bin/Kubernetic Portal.app), with CGO for the system's webview
	cd backend && CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=11.0 go build -tags desktop -trimpath -ldflags "$(LDFLAGS)" \
		-o ../bin/kubernetic-portal-desktop ./cmd/kubernetic-portal
	@if [ "$$(uname)" = Darwin ]; then \
		rm -rf "$(APP)" && mkdir -p "$(APP)/Contents/MacOS" && \
		cp bin/kubernetic-portal-desktop "$(APP)/Contents/MacOS/kubernetic-portal" && \
		sed 's/VERSION/$(patsubst v%,%,$(VERSION))/g' desktop/darwin/Info.plist > "$(APP)/Contents/Info.plist" && \
		echo "Built $(APP)"; \
	fi

.PHONY: embed
embed: ui-deps ## Build the demo package (@harbur/kubernetic-portal-demo) into ui/embed/dist
	pnpm -C ui build:embed

.PHONY: docker
docker: ## Build the container image
	docker build --build-arg VERSION=$(VERSION) -t $(IMAGE) .

.PHONY: clean
clean: ## Remove build outputs
	rm -rf bin ui/dist ui/dist-demo ui/embed/dist
	find $(UI_DIST) $(SEED_DST) -mindepth 1 ! -name .gitkeep -delete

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
	(cd backend && CONFIG_FILE=$(abspath $(CONFIG)) go run ./cmd/kubernetic-portal serve) & \
	pnpm -C ui dev

.PHONY: dev-backend
dev-backend: seed ## Backend from source only (API on :8080)
	cd backend && CONFIG_FILE=$(abspath $(CONFIG)) go run ./cmd/kubernetic-portal serve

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
