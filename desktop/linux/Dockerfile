# Builds the Linux desktop app where make can't natively (`make desktop-linux`
# on macOS): GTK 4 and WebKitGTK 6.0 to build against, and Go. The glibc it
# links is the oldest the app runs with: the base follows Renovate, older
# distributions only once a user asks.
FROM golang:1.27 AS go

FROM ubuntu:26.04
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential pkg-config ca-certificates git libgtk-4-dev libwebkitgtk-6.0-dev \
 && rm -rf /var/lib/apt/lists/*
COPY --from=go /usr/local/go /usr/local/go
ENV PATH=/usr/local/go/bin:/root/go/bin:$PATH
# The source is mounted from a checkout another user owns: let Go's VCS stamping read it.
RUN git config --global --add safe.directory '*'
