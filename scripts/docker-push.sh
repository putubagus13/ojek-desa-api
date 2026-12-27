#!/usr/bin/env bash
# Bangun image API dan migrasi untuk server arm64 (Oracle Cloud Ampere), lalu kirim ke Docker Hub.
#
#   docker login                      # sekali, dengan access token (read & write)
#   ./scripts/docker-push.sh          # build + push
#   ./scripts/docker-push.sh --build-only   # build saja ke Docker lokal, tanpa push
#
# Variabel opsional: DOCKERHUB_NAMESPACE (bawaan putubagus13), PLATFORM (bawaan linux/arm64; isi
# linux/amd64 untuk server Intel/AMD), ALLOW_DIRTY=1 (izinkan perubahan yang belum di-commit).
#
# Tag per image: versi dari package.json, sha-<commit>, dan latest. Server sebaiknya memakai tag
# versi/sha supaya rollback bisa menunjuk ke tag lama; `latest` hanya kemudahan.
set -euo pipefail

cd "$(dirname "$0")/.."

NAMESPACE="${DOCKERHUB_NAMESPACE:-putubagus13}"
PLATFORM="${PLATFORM:-linux/arm64}"
BUILD_ONLY=0
[ "${1:-}" = "--build-only" ] && BUILD_ONLY=1

VERSION="$(sed -n 's/^  "version": "\(.*\)".*/\1/p' package.json | head -1)"
SHA="$(git rev-parse --short=7 HEAD)"
[ -n "$VERSION" ] || { echo "Versi tidak ditemukan di package.json" >&2; exit 1; }

# Image berisi kode yang ada di folder ini; tag sha harus benar-benar menunjuk ke commit-nya.
if [ -n "$(git status --porcelain)" ] && [ "${ALLOW_DIRTY:-}" != "1" ]; then
  echo "Ada perubahan yang belum di-commit; tag sha-$SHA akan menyesatkan." >&2
  echo "Commit dulu, atau jalankan dengan ALLOW_DIRTY=1." >&2
  exit 1
fi

if [ "$BUILD_ONLY" = "1" ]; then
  OUTPUT="--load"
else
  OUTPUT="--push"
fi

# build_image <nama-image> <target-dockerfile>
build_image() {
  local name="$1" target="$2" repo="$NAMESPACE/$1"
  echo "==> $repo:$VERSION ($target, $PLATFORM)"
  docker buildx build \
    --platform "$PLATFORM" \
    --target "$target" \
    -t "$repo:$VERSION" -t "$repo:sha-$SHA" -t "$repo:latest" \
    $OUTPUT .
}

build_image ojek-desa-api runtime
build_image ojek-desa-api-migrate migrate

echo "Selesai. Tag: $VERSION, sha-$SHA, latest"
