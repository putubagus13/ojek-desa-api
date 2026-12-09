#!/usr/bin/env bash
# Memproses peta .osm.pbf menjadi data OSRM (extract, partition, customize) di folder osrm-data/.
#
#   ./scripts/osrm-prepare.sh /path/ke/sumatra.osm.pbf
#
# Hasil ditulis ke folder sementara lalu menggantikan osrm-data/ hanya bila semua tahap berhasil;
# folder lama disimpan sebagai osrm-data.lama (untuk kembali bila peta baru bermasalah).
# Setelah selesai: docker compose -f docker-compose.staging.yml --env-file .env.staging up -d osrm
#
# Variabel opsional: OSRM_DIR (bawaan ./osrm-data), OSRM_IMAGE (harus sama dengan docker-compose
# .staging.yml: data hanya terbaca oleh versi OSRM yang sama dengan yang memprosesnya).
set -euo pipefail

# Path peta dijadikan absolut dulu, karena skrip pindah ke folder repo di bawah ini.
PBF="${1:-}"
if [ -n "$PBF" ] && [ -f "$PBF" ]; then
  PBF="$(cd "$(dirname "$PBF")" && pwd)/$(basename "$PBF")"
fi

cd "$(dirname "$0")/.."

OSRM_IMAGE="${OSRM_IMAGE:-ghcr.io/project-osrm/osrm-backend:v26.11.0-debian}"
OSRM_DIR="${OSRM_DIR:-./osrm-data}"
# Perkiraan kasar dari uji Monaco; bukan jaminan. Hasil proses sekitar beberapa kali ukuran peta.
DISK_FACTOR=10
RAM_FACTOR=12

if [ -z "$PBF" ] || [ ! -f "$PBF" ]; then
  echo "Pemakaian: $0 <berkas .osm.pbf>" >&2
  exit 1
fi

# Ukuran dalam MB; `du -k` tersedia di Linux dan macOS.
PBF_MB=$(( $(du -k "$PBF" | cut -f1) / 1024 + 1 ))
FREE_MB=$(( $(df -k . | awk 'NR==2 {print $4}') / 1024 ))
NEED_DISK_MB=$(( PBF_MB * DISK_FACTOR ))
if [ "$FREE_MB" -lt "$NEED_DISK_MB" ]; then
  echo "Disk kosong ${FREE_MB} MB, perlu sekitar ${NEED_DISK_MB} MB (${DISK_FACTOR}x ukuran peta)." >&2
  exit 1
fi

# Hanya Linux yang punya MemAvailable; di mesin lain pemeriksaan RAM dilewati.
if [ -r /proc/meminfo ]; then
  AVAIL_MB=$(( $(awk '/MemAvailable/ {print $2}' /proc/meminfo) / 1024 ))
  NEED_RAM_MB=$(( PBF_MB * RAM_FACTOR ))
  if [ "$AVAIL_MB" -lt "$NEED_RAM_MB" ]; then
    echo "PERINGATAN: RAM tersedia ${AVAIL_MB} MB, osrm-extract biasanya butuh sekitar ${NEED_RAM_MB} MB." >&2
    echo "Tambahkan swap sementara bila proses berhenti dengan 'Killed' (lihat runbook)." >&2
  fi
fi

NEW_DIR="${OSRM_DIR}.baru"
rm -rf "$NEW_DIR"
mkdir -p "$NEW_DIR"
# Path absolut untuk `docker run -v`; OSRM_DIR boleh relatif maupun absolut.
NEW_DIR_ABS="$(cd "$NEW_DIR" && pwd)"
# Bila gagal di tengah jalan (atau dihentikan), folder sementara dibuang dan osrm-data/ yang lama
# tidak disentuh. EXIT dipakai karena trap ERR tidak berlaku di dalam fungsi.
FINISHED=0
trap 'if [ "$FINISHED" != 1 ]; then rm -rf "$NEW_DIR"; fi' EXIT

# OSRM menulis hasil di samping berkas masukan, jadi peta disalin ke folder sementara dengan
# nama tetap (peta.osm.pbf) yang juga dipakai perintah server di compose.
cp "$PBF" "$NEW_DIR/peta.osm.pbf"

run_osrm() {
  docker run --rm -v "$NEW_DIR_ABS:/data" "$OSRM_IMAGE" "$@"
}

echo "==> osrm-extract (profil mobil)"
run_osrm osrm-extract -p /opt/car.lua /data/peta.osm.pbf
echo "==> osrm-partition"
run_osrm osrm-partition /data/peta.osrm
echo "==> osrm-customize"
run_osrm osrm-customize /data/peta.osrm

# Peta mentah tidak diperlukan server; hasil proses sudah mandiri.
rm -f "$NEW_DIR/peta.osm.pbf"

if [ -d "$OSRM_DIR" ]; then
  rm -rf "${OSRM_DIR}.lama"
  mv "$OSRM_DIR" "${OSRM_DIR}.lama"
fi
mv "$NEW_DIR" "$OSRM_DIR"
FINISHED=1

echo "Selesai. Data di $OSRM_DIR ($(du -sh "$OSRM_DIR" | cut -f1))."
echo "Jalankan: docker compose -f docker-compose.staging.yml --env-file .env.staging up -d osrm"
