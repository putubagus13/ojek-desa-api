#!/bin/sh
# Backup harian (NFR-08): dump database + arsip berkas unggahan, simpan RETENTION_DAYS hari.
# Dijalankan di dalam kontainer `backup` (docker-compose.staging.yml) atau langsung di host
# yang punya pg_dump. Variabel: PGHOST PGUSER PGPASSWORD PGDATABASE, BACKUP_DIR, UPLOAD_DIR,
# RETENTION_DAYS (bawaan 14).
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
UPLOAD_DIR="${UPLOAD_DIR:-/data/uploads}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
DB_FILE="$BACKUP_DIR/ojek-desa-db-$STAMP.dump"
FILES_FILE="$BACKUP_DIR/ojek-desa-uploads-$STAMP.tar.gz"

mkdir -p "$BACKUP_DIR"
# Sisa berkas sementara dari proses yang gagal tidak boleh menumpuk di folder backup.
trap 'rm -f "$DB_FILE.tmp" "$FILES_FILE.tmp"' EXIT

# Tulis ke berkas sementara lalu pindahkan, supaya backup separuh jadi tidak pernah tampak valid.
pg_dump --format=custom --no-owner --file="$DB_FILE.tmp"
if [ ! -s "$DB_FILE.tmp" ]; then
  echo "Backup database kosong, dibatalkan" >&2
  exit 1
fi
mv "$DB_FILE.tmp" "$DB_FILE"

if [ -d "$UPLOAD_DIR" ]; then
  tar -czf "$FILES_FILE.tmp" -C "$UPLOAD_DIR" .
  mv "$FILES_FILE.tmp" "$FILES_FILE"
fi

# Pembersihan dilakukan setelah backup baru berhasil, agar kegagalan tidak menghabiskan backup lama.
find "$BACKUP_DIR" -name 'ojek-desa-*' -type f -mtime "+$RETENTION_DAYS" -delete

echo "Backup selesai: $DB_FILE"
