#!/usr/bin/env bash
# Package tracked deployment files without local state, secrets or tokenizer data.
set -euo pipefail
: "${MD_VERSION:?Set MD_VERSION}" "${RUNNER_TAG:?Set RUNNER_TAG}"
registry=${MD_REGISTRY:-swr.cn-north-4.myhuaweicloud.com/modeldoctor}
registry=${registry%/}
[[ $registry =~ ^[a-zA-Z0-9.:-]+/[a-z0-9._/-]+$ ]] || exit 2
for tag in "$MD_VERSION" "$RUNNER_TAG"; do
  [[ $tag =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || exit 2
done
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-modeldoctor-installer-$MD_VERSION.tar.gz}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
git -C "$root" archive HEAD install.sh deploy/compose deploy/charts deploy/offline | tar -xf - -C "$stage"
printf 'MD_REGISTRY=%s\nMD_VERSION=%s\nRUNNER_TAG=%s\n' "$registry" "$MD_VERSION" "$RUNNER_TAG" > "$stage/release.env"
manifest="$stage/deploy/offline/images.txt"
sed -e "s|swr\.cn-north-4\.myhuaweicloud\.com/modeldoctor/|$registry/|g" \
    "$manifest" > "$manifest.new"
mv "$manifest.new" "$manifest"
COPYFILE_DISABLE=1 tar -czf "$out" -C "$stage" .
