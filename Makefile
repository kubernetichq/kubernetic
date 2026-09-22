# Builds the UI, embeds it and the seed in the Go binary, and runs it.
#
#   make              build bin/kubernetic-idp (UI + seed + backend)
#   make run          build, then serve on http://127.0.0.1:8080 with ~/.kube/config
#   make install-hub  install the CRDs, admission policy and seed on the hub
#   make dev          backend from source, plus the UI with hot reload on :5173
#   make demo         the UI alone, on the in-memory fake, on :5173
#   make test         go vet, go test, UI typecheck

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
BIN     := bin/kubernetic-idp
CONFIG  ?= backend/application.yaml
IMAGE   ?= ghcr.io/dkapanidis/kubernetic-idp:$(VERSION)

UI_DIST   := backend/web/dist
SEED_SRC  := ui/src/api/fake/seed/idp
SEED_DST  := backend/manifests/seed
LDFLAGS   := -s -w -X main.version=$(VERSION)

.PHONY: all build ui ui-deps seed backend run install-hub dev dev-backend demo storybook test clean docker

all: build

build: ui seed backend

ui-deps:
	pnpm -C ui install --frozen-lockfile

## ui: build the standalone UI and copy it where the backend embeds it
ui: ui-deps
	pnpm -C ui build
	find $(UI_DIST) -mindepth 1 ! -name .gitkeep -delete
	cp -R ui/dist/. $(UI_DIST)/

## seed: copy the seed resources the fake backend runs on, for install to create
seed:
	find $(SEED_DST) -mindepth 1 ! -name .gitkeep -delete
	cp $(SEED_SRC)/*.yaml $(SEED_DST)/

backend:
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o ../$(BIN) ./cmd/kubernetic-idp

run: build
	CONFIG_FILE=$(CONFIG) $(BIN) serve

install-hub: seed backend
	CONFIG_FILE=$(CONFIG) $(BIN) install

## dev: the backend from source (API only) and Vite proxying /api to it
dev:
	@trap 'kill 0' INT TERM EXIT; \
	(cd backend && CONFIG_FILE=application.yaml go run ./cmd/kubernetic-idp serve) & \
	pnpm -C ui dev

dev-backend:
	cd backend && CONFIG_FILE=application.yaml go run ./cmd/kubernetic-idp serve

demo: ui-deps
	pnpm -C ui dev:demo

storybook: ui-deps
	pnpm -C ui storybook

test: seed
	cd backend && go vet ./... && go test ./...
	pnpm -C ui typecheck

docker:
	docker build --build-arg VERSION=$(VERSION) -t $(IMAGE) .

clean:
	rm -rf bin ui/dist ui/dist-demo
	find $(UI_DIST) $(SEED_DST) -mindepth 1 ! -name .gitkeep -delete
