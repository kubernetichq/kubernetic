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
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/kubernetic-portal ./cmd/kubernetic

FROM gcr.io/distroless/static-debian12:nonroot
# Apache-2.0, but ee/ (in the binary, off without a key): LICENSE, ee/LICENSE.
LABEL org.opencontainers.image.licenses="Apache-2.0 AND LicenseRef-Kubernetic-EE"
COPY --from=backend /out/kubernetic-portal /kubernetic-portal
ENV CONFIG_FILE=/etc/kubernetic-portal/application.yaml
EXPOSE 8080
ENTRYPOINT ["/kubernetic-portal"]
CMD ["serve"]
