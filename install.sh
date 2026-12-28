#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")" && pwd)
project=${MD_PROJECT:-modeldoctor}
state=${MD_STATE:-$HOME/.modeldoctor/$project}
mode=docker action=install offline=0 build=0 context= registry= values= archive= output=
die() { echo "ModelDoctor: $*" >&2; exit 1; }
checksum() {
  if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}
usage() {
  cat <<'HELP'
./install.sh [install|upgrade|check|package|backup|restore|uninstall]
  --mode docker|k8s  --offline  --archive FILE  --output FILE
  --build            Build Docker images from source
  --context NAME     Explicit Kubernetes context
  --values FILE      Helm overrides
  --registry HOST    Internal registry for offline Helm installations
Docker configuration: MD_PROJECT, MD_STATE, MD_PORT, MD_TOOLS, MD_STORAGE, MD_VERSION, RUNNER_TAG, MD_REGISTRY.
HELP
}
while (( $# )); do
  case "$1" in
    install|upgrade|check|package|backup|restore|uninstall) action=$1; shift;;
    --mode) mode=$2; shift 2;;
    --context) context=$2; shift 2;;
    --values) values=$2; shift 2;;
    --registry) registry=$2; shift 2;;
    --archive) archive=$2; shift 2;;
    --output) output=$2; shift 2;;
    --offline) offline=1; shift;;
    --build) build=1; shift;;
    -h|--help) usage; exit 0;;
    *) die "Unknown argument $1";;
  esac
done
[[ $project =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "Invalid MD_PROJECT"
[[ $mode = docker || $mode = k8s ]] || die "Unknown mode"
(( !offline || !build )) || die "Offline builds are not allowed"
# A release ships an immutable app + runner version pair. Never eval a supplied env file.
read_setting() { awk -v key="$2" 'index($0,key"=")==1 {print substr($0,length(key)+2);exit}' "$1"; }
if [[ -f "$root/release.env" ]]; then
  MD_REGISTRY=${MD_REGISTRY:-$(read_setting "$root/release.env" MD_REGISTRY)}
  MD_VERSION=${MD_VERSION:-$(read_setting "$root/release.env" MD_VERSION)}
  RUNNER_TAG=${RUNNER_TAG:-$(read_setting "$root/release.env" RUNNER_TAG)}
fi
registry_path=${MD_REGISTRY:-swr.cn-north-4.myhuaweicloud.com/modeldoctor}
registry_path=${registry_path%/}
[[ $registry_path = */?* && $registry_path != *://* ]] || die "Use MD_REGISTRY=host/project"
if [[ $mode = k8s ]]; then
  [[ -n $context ]] || die "Use --context NAME"
  command -v helm >/dev/null || die "Helm required"
  args=(--kube-context "$context" --namespace "$project")
  chart="$root/deploy/charts/modeldoctor"
  case $action in
    check) helm status "$project" "${args[@]}"; exec helm test "$project" "${args[@]}";;
    install|upgrade) ;;
    *) die "Use deploy/offline for K8s packages and the Helm runbook for data operations";;
  esac
  (( !build )) || die "--build is Docker only"
  overrides=()
  if ((offline)); then
    [[ -f $archive && -n $registry ]] || die "Supply --archive images.tar --registry internal-host"
    tmp=$(mktemp -d)
    trap 'rm -f "$tmp/values.yaml"; rmdir "$tmp"' EXIT
    bash "$root/deploy/offline/load-and-push.sh" --archive "$archive" --registry "$registry" --project modeldoctor |
      awk '/^---8<--- values-offline/{p=1;next} /^---8</{p=0} p' >"$tmp/values.yaml"
    for key in image benchmarks storage database test; do
      grep -q "^$key:" "$tmp/values.yaml" || die "Missing offline image group: $key"
    done
    overrides+=(-f "$tmp/values.yaml" --set benchmarks.hf.offline=true)
  elif [[ -n ${MD_VERSION:-} && -n ${RUNNER_TAG:-} ]]; then
    repo=${RUNNER_REPO:-$registry_path}
    overrides+=(--set-string "image.registry=${registry_path%%/*}" --set-string "image.repository=${registry_path#*/}/modeldoctor" --set-string "image.tag=$MD_VERSION")
    for tool in guidellm vegeta aiperf evalscope tau3; do
      overrides+=(--set-string "benchmarks.runnerImages.$tool=$repo/md-runner-$tool:$RUNNER_TAG")
    done
  elif [[ -z $values ]]; then
    die "Supply release.env, MD_VERSION and RUNNER_TAG, or --values"
  fi
  [[ -z $values ]] || overrides+=(-f "$values")
  helm upgrade --install "$project" "$chart" "${args[@]}" "${overrides[@]}" --create-namespace --wait --timeout 15m
  helm test "$project" "${args[@]}"
  exit
fi

ver=$(docker compose version --short) || die "Docker Compose v2.20+ required"
ver=${ver#v}
awk -F. '$1>2 || ($1==2 && $2>=20){ok=1} END{exit !ok}' <<< "$ver" || die "Docker Compose v2.20+ required"
arch=$(docker version --format '{{.Server.Arch}}')
[[ $arch = arm64 || $arch = amd64 ]] || die "Unsupported architecture $arch"
# An unrelated developer shell must never redirect a migration or replace generated keys.
unset DATABASE_URL MD_OUTPUT_DIR S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY S3_BUCKET
unset DB_PASSWORD JWT_ACCESS_SECRET COMPOSE_WORKER_TOKEN CONNECTION_API_KEY_ENCRYPTION_KEY ALERTMANAGER_WEBHOOK_SECRET
dir="$root/deploy/compose"
if [[ -f "$root/bundle.env" ]]; then
  (( !build )) || die "Cannot rebuild from offline bundle"
  offline=1
  export HF_HUB_OFFLINE=1
fi
mkdir -p "$state"
config="$state/settings.env"
keys="$state/keys.env"
# Restore only into a new project. Never replace live volumes or credentials.
if [[ $action = restore ]]; then
  [[ -f $archive && ! -e $keys && ! -e $config ]] || die "Use --archive and a fresh MD_PROJECT"
  for vol in database reports objects; do
    if docker volume inspect "${project}_$vol" >/dev/null 2>&1; then die "Volume exists: $vol"; fi
  done
  tar -xOf "$archive" keys.env >"$keys"
  tar -xOf "$archive" settings.env >"$config"
  chmod 600 "$keys" "$config"
  if [[ -n ${MD_PORT:-} ]]; then
    sed '/^MD_PORT=/d' "$config" >"$state/recovered.env"
    echo "MD_PORT=$MD_PORT" >>"$state/recovered.env"
    mv "$state/recovered.env" "$config"
  fi
fi
if [[ ! -f $config && $action != install && $action != package ]]; then die "No installation in $state"; fi
if [[ ! -s $keys ]]; then
  [[ ! -e $config ]] || die "Missing keys.env, restore original keys"
  for vol in database reports objects; do
    if docker volume inspect "${project}_$vol" >/dev/null 2>&1; then die "Existing volumes require original keys"; fi
  done
  command -v openssl >/dev/null || die "openssl required"
  (
    set -e
    for key in DB_PASSWORD JWT_ACCESS_SECRET ALERTMANAGER_WEBHOOK_SECRET COMPOSE_WORKER_TOKEN MINIO_PASSWORD; do
      value=$(openssl rand -hex 32)
      echo "$key=$value"
    done
    value=$(openssl rand -base64 32)
    echo "CONNECTION_API_KEY_ENCRYPTION_KEY=$value"
  ) >"$state/keys.new"
  mv "$state/keys.new" "$keys"
fi
if [[ ! -e $config ]]; then
  if ((offline)); then
    [[ -s "$root/images.tar" && -f "$root/bundle.env" ]] || die "Unpack a Docker delivery bundle first"
    cp "$root/bundle.env" "$config"
  else
    if [[ -z ${MD_VERSION:-} && -f "$root/Dockerfile" ]]; then build=1; fi
    if ((build)); then
      export MD_VERSION=${MD_VERSION:-local}
      export RUNNER_TAG=${RUNNER_TAG:-local}
      export RUNNER_REPO=${RUNNER_REPO:-modeldoctor-local}
      export APP_IMAGE=${APP_IMAGE:-modeldoctor-local/modeldoctor:$MD_VERSION}
    fi
    : "${MD_VERSION:?Release version required}" "${RUNNER_TAG:?Runner tag required}"
    cat >"$config" <<ENV
APP_IMAGE=${APP_IMAGE:-$registry_path/modeldoctor:$MD_VERSION}
RUNNER_REPO=${RUNNER_REPO:-$registry_path}
RUNNER_TAG=$RUNNER_TAG
MD_TOOLS=${MD_TOOLS:-guidellm,vegeta}
MD_STORAGE=${MD_STORAGE:-local}
ENV
  fi
  echo "MD_PORT=${MD_PORT:-3001}" >>"$config"
fi
if [[ $action = upgrade ]]; then
  if ((offline)); then
    [[ -s "$root/bundle.env" ]] || die "Missing bundle.env"
    cp "$root/bundle.env" "$state/next.env"
  else
    : "${MD_VERSION:?Supply MD_VERSION}" "${RUNNER_TAG:?Supply RUNNER_TAG}"
    awk -v ver="$MD_VERSION" -v runner="$RUNNER_TAG" '/^APP_IMAGE=/{sub(/:[^:]*$/,":"ver)} /^RUNNER_TAG=/{ $0="RUNNER_TAG="runner } {print}' "$config" >"$state/next.env"
  fi
  [[ $(read_setting "$config" MD_STORAGE) = "$(read_setting "$state/next.env" MD_STORAGE)" ]] || die "Storage migration requires an explicit data transfer"
  cp "$config" "$state/previous.env"
  config="$state/next.env"
fi
tools=$(read_setting "$config" MD_TOOLS)
storage=$(read_setting "$config" MD_STORAGE)
app=$(read_setting "$config" APP_IMAGE)
repo=$(read_setting "$config" RUNNER_REPO)
tag=$(read_setting "$config" RUNNER_TAG)
port=${MD_PORT:-$(read_setting "$state/settings.env" MD_PORT)}
export MD_PORT=${port:-3001}
[[ $MD_PORT =~ ^[1-9][0-9]{0,4}$ ]] && (( MD_PORT <= 65535 )) || die "Invalid MD_PORT"
if [[ $action = install && $app = modeldoctor-local/* && $offline = 0 ]] && ! docker image inspect "$app" >/dev/null 2>&1; then build=1; fi
export APP_IMAGE="$app" RUNNER_REPO="$repo" RUNNER_TAG="$tag" MD_TOOLS="$tools"
[[ $tools =~ ^(guidellm|vegeta|aiperf|evalscope|tau3|vllm-omni-bench)(,(guidellm|vegeta|aiperf|evalscope|tau3|vllm-omni-bench))*$ ]] || die "Invalid tool list"
profiles=$tools
external="$state/external.env"
touch "$external"
if [[ -z ${DATABASE_URL:-} ]] && ! grep -q '^DATABASE_URL=.' "$external"; then profiles="$profiles,bundled-db"; fi
case $storage in
  local) export MD_OUTPUT_DIR=/reports;;
  minio)
    profiles="$profiles,bundled-minio"
    export S3_ENDPOINT=http://minio:9000 S3_ACCESS_KEY=modeldoctor
    S3_SECRET_KEY=$(read_setting "$keys" MINIO_PASSWORD); export S3_SECRET_KEY;;
  s3)
    for k in S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY S3_SECRET_KEY; do
      grep -q "^$k=." "$external" || die "Set $k in $external"
    done;;
  *) die "MD_STORAGE must be local, minio or s3";;
esac
export COMPOSE_PROFILES="$profiles"
dc() { docker compose -p "$project" --env-file "$config" --env-file "$keys" --env-file "$external" -f "$dir/compose.yaml" "$@"; }
dc config --quiet
case $action in
  check)
    dc ps
    for svc in api ${tools//,/ }; do
      id=$(dc ps -q "$svc")
      [[ -n "$id" && $(docker inspect -f '{{.State.Health.Status}}' "$id") = healthy ]] || die "$svc is not healthy"
    done
    dc exec -T api node -e "fetch('http://localhost:3001/api/health').then(async r=>{console.log(await r.text());process.exit(r.ok?0:1)})"; exit;;
  uninstall) dc down --remove-orphans; echo "Volumes and $state retained"; exit;;
esac
if [[ $action != backup ]]; then
  if ((offline)); then
    (cd "$root" && checksum -c images.sha256)
    [[ $(cat "$root/architecture") = "$arch" ]] || die "Bundle architecture mismatch"
    docker load -i "$root/images.tar"
  elif ((build)); then
    docker build --pull -t "$app" "$root"
    for tool in ${tools//,/ }; do
      docker build -t "$repo/md-runner-$tool:$tag" -f "$root/apps/benchmark-runner/images/$tool.Dockerfile" "$root/apps/benchmark-runner"
    done
  fi
  images=$(dc config --images | sort -u)
  for image in $images; do
    if ! docker image inspect "$image" >/dev/null 2>&1; then
      (( !offline )) || die "Missing offline image $image"
      docker pull "$image"
    fi
    [[ $(docker image inspect --format '{{.Architecture}}' "$image") = "$arch" ]] || die "Architecture mismatch $image"
  done
fi
if [[ $action = backup || $action = restore ]]; then
  [[ $profiles = *bundled-db* && $storage != s3 ]] || die "Back up external services separately"
  volumes=(database reports)
  if [[ $storage = minio ]]; then volumes+=(objects); fi
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp"/*.tar "$tmp/keys.env" "$tmp/settings.env"; rmdir "$tmp"' EXIT
  if [[ $action = backup ]]; then
    [[ -n $output && ! -e $output ]] || die "Choose a new --output backup.tar"
    cp "$keys" "$config" "$tmp/"
    running=$(dc exec -T postgres psql -U modeldoctor -Atc "SELECT count(*) FROM benchmarks WHERE status IN ('pending','submitted','running')")
    [[ $running = 0 ]] || die "Wait for active benchmarks before backup"
    dc stop
    trap 'dc up --pull never --no-build --wait --wait-timeout 300; rm -f "$tmp"/*.tar "$tmp/keys.env" "$tmp/settings.env"; rmdir "$tmp"' EXIT
    for vol in "${volumes[@]}"; do
      docker volume inspect "${project}_$vol" >/dev/null
      docker run --pull never --network none --rm -u 0 -v "${project}_$vol:/data:ro" "$app" tar -C /data -cf - . >"$tmp/$vol.tar"
    done
    tar -cf "$output" -C "$tmp" keys.env settings.env $(printf '%s.tar ' "${volumes[@]}")
    echo "Private backup includes keys. Store securely."
    exit
  fi
  dc create --pull never --no-build
  for vol in "${volumes[@]}"; do
    tar -xOf "$archive" "$vol.tar" | docker run --pull never --network none --rm -i -u 0 -v "${project}_$vol:/data" "$app" tar -C /data -xf -
  done
fi
if [[ $action = package ]]; then
  [[ -n $output && ! -e $output ]] || die "Choose a new --output directory"
  [[ $profiles = *bundled-db* ]] || die "Package with the bundled database so offline installations include PostgreSQL"
  mkdir -p "$output/deploy/compose"
  cp "$root/install.sh" "$output/"
  cp "$dir/compose.yaml" "$dir/worker.py" "$output/deploy/compose/"
  chmod 644 "$output/deploy/compose/worker.py"
  chmod 755 "$output/install.sh"
  cp "$dir/README.md" "$output/README.md"
  grep -E '^(APP_IMAGE|RUNNER_REPO|RUNNER_TAG|MD_TOOLS|MD_STORAGE)=' "$config" >"$output/bundle.env"
  echo "$arch" >"$output/architecture"
  docker save -o "$output/images.tar" $images
  (cd "$output" && checksum images.tar >images.sha256)
  exit
fi
if ((offline)); then export HF_HUB_OFFLINE=1; fi
dc up --no-build --pull never --remove-orphans --wait --wait-timeout 300
if [[ $action = upgrade ]]; then
  sed "/^MD_PORT=/d" "$config" >"$state/approved.env"
  echo "MD_PORT=$MD_PORT" >>"$state/approved.env"
  mv "$state/approved.env" "$state/settings.env"
fi
echo "ModelDoctor ready at ${APP_BASE_URL:-http://localhost:$MD_PORT}. Register the first administrator before opening public access."
