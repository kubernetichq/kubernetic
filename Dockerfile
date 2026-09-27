# UI first, then the Go binary that embeds it, then a minimal runtime.
# Both build stages run on the builder's platform and the Go build
# cross-compiles, so a multi-arch build never emulates node or go.

FROM --platform=$BUILDPLATFORM node:24-alpine AS ui
RUN corepack enable
WORKDIR /src/ui
COPY ui/package.json ui/pnpm-lock.yaml ui/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ ./
RUN pnpm build

FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS backend
ARG VERSION=dev
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
COPY --from=ui /src/ui/dist/ web/dist/
COPY ui/src/seed/*.yaml manifests/seed/
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/kubernetic-portal ./cmd/kubernetic-portal

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=backend /out/kubernetic-portal /kubernetic-portal
ENV CONFIG_FILE=/etc/kubernetic-portal/application.yaml
EXPOSE 8080
ENTRYPOINT ["/kubernetic-portal"]
CMD ["serve"]
