#!/usr/bin/env bash
# SWR expects a Docker v2 manifest list. Check each child before publishing it.
set -euo pipefail
export DOCKER_CLI_EXPERIMENTAL=enabled
ref=${1:?expected registry/repository:tag}
shift
(( $# > 0 )) || exit 2
refs=()
for platform in "$@"; do
  child="$ref-${platform##*/}"
  docker manifest inspect --verbose "$child" | python3 -c '
import json, sys
desc = json.load(sys.stdin)["Descriptor"]
platform = desc["platform"]
if platform["os"] + "/" + platform["architecture"] != sys.argv[1]:
    sys.exit("Unexpected platform for " + sys.argv[2])
' "$platform" "$child"
  refs+=("$child")
done
docker manifest rm "$ref" >/dev/null 2>&1 || true
docker manifest create "$ref" "${refs[@]}"
docker manifest push --purge "$ref"
docker manifest inspect "$ref" | python3 -c '
import json, sys
items = json.load(sys.stdin)["manifests"]
actual = sorted(m["platform"]["os"] + "/" + m["platform"]["architecture"] for m in items)
if actual != sorted(sys.argv[1:]):
    sys.exit("Platform mismatch: " + str(actual))
print(", ".join(actual))
' "$@"
