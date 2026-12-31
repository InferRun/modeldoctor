#!/bin/sh
# Build locally. No registry credentials or publishing required.
set -eu
cd "$(dirname "$0")"
build_component() {
  docker buildx build --load --build-arg "COMPONENT=$1" --build-arg "REVISION=$2" \
    --tag "${MINIO_PREFIX:-ci.local}/$1:$3" .
}
build_component minio 0d7408fc9969caf07de6a8c3a84f9fbb10a6739e RELEASE.2025-04-22T22-12-26Z
build_component mc b00526b153a31b36767991a4f5ce2cced435ee8e RELEASE.2025-04-16T18-13-26Z
