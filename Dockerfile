# UI first, then the Go binary that embeds it, then a minimal runtime.
# Both build stages run on the builder's platform and the Go build
# cross-compiles, so a multi-arch build never emulates node or go.

FROM --platform=$BUILDPLATFORM node:26-alpine AS ui
# Node 25+ no longer ships corepack: install it, so packageManager in package.json still picks pnpm.
RUN npm install -g corepack && corepack enable
WORKDIR /src/ui
COPY ui/package.json ui/pnpm-lock.yaml ui/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ ./
# What's new: the UI bundles the changelog (ui/src/lib/changelog.ts).
COPY CHANGELOG.md /src/
RUN pnpm build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS backend
ARG VERSION=dev
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
COPY --from=ui /src/ui/dist/ web/dist/
COPY ui/src/seed/*.yaml manifests/seed/
# The license notices the binary embeds, and the same as text for /licenses
# (make notices): the Go modules of every build, the npm packages the UI bundles.
COPY LICENSE NOTICE /src/
COPY ee/LICENSE /src/ee/
RUN go run ./notices/gen -ui web/dist/third-party-notices.json -root .. -out notices/dist -text /out/licenses/THIRD_PARTY_NOTICES \
 && cp ../LICENSE ../NOTICE /out/licenses/ && mkdir /out/licenses/ee && cp ../ee/LICENSE /out/licenses/ee/
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/kubernetic ./cmd/kubernetic

FROM gcr.io/distroless/static-debian12:nonroot
# Apache-2.0, but ee/ (in the binary, off without a key): LICENSE, ee/LICENSE.
LABEL org.opencontainers.image.licenses="Apache-2.0 AND LicenseRef-Kubernetic-EE"
# LICENSE, NOTICE, ee/LICENSE and THIRD_PARTY_NOTICES; `licenses` prints them too.
COPY --from=backend /out/licenses/ /licenses/
COPY --from=backend /out/kubernetic /kubernetic
ENV CONFIG_FILE=/etc/kubernetic/application.yaml
EXPOSE 8080
ENTRYPOINT ["/kubernetic"]
CMD ["serve"]
