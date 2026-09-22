# UI first, then the Go binary that embeds it, then a minimal runtime.

FROM node:24-alpine AS ui
RUN corepack enable
WORKDIR /src/ui
COPY ui/package.json ui/pnpm-lock.yaml ui/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ ./
RUN pnpm build

FROM golang:1.26-alpine AS backend
ARG VERSION=dev
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
COPY --from=ui /src/ui/dist/ web/dist/
COPY ui/src/api/fake/seed/idp/*.yaml manifests/seed/
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/kubernetic-idp ./cmd/kubernetic-idp

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=backend /out/kubernetic-idp /kubernetic-idp
ENV CONFIG_FILE=/etc/kubernetic-idp/application.yaml
EXPOSE 8080
ENTRYPOINT ["/kubernetic-idp"]
CMD ["serve"]
