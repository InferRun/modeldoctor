# Rebuild the chart's two upstream releases for isolated acceptance clusters.
FROM golang:1.24-bookworm AS build
ARG COMPONENT
ARG REVISION
WORKDIR /src
RUN git init -q && git remote add origin "https://github.com/minio/${COMPONENT}.git" && \
    git fetch --depth=1 origin "$REVISION" && git checkout --detach FETCH_HEAD && \
    test "$(git rev-parse HEAD)" = "$REVISION"
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -mod=readonly -trimpath -ldflags="-s -w" -o "/out/$COMPONENT" .

FROM debian:bookworm-slim
ARG COMPONENT
ARG REVISION
LABEL org.opencontainers.image.source="https://github.com/minio/${COMPONENT}" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /src/LICENSE /usr/share/doc/minio/LICENSE
COPY --from=build /out/ /usr/local/bin/
RUN "$COMPONENT" --version
