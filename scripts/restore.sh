#!/bin/sh
# Memulihkan database dari berkas backup. MENIMPA isi database tujuan, jadi wajib konfirmasi:
#   CONFIRM_RESTORE=yes sh scripts/restore.sh /backups/ojek-desa-db-YYYYMMDD-HHMMSS.dump
# Variabel: PGHOST PGUSER PGPASSWORD PGDATABASE.
set -eu

FILE="${1:-}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "Pemakaian: sh restore.sh <berkas .dump>" >&2
  exit 2
fi
if [ "${CONFIRM_RESTORE:-}" != "yes" ]; then
  echo "Restore menimpa database $PGDATABASE. Ulangi dengan CONFIRM_RESTORE=yes bila yakin." >&2
  exit 2
fi

pg_restore --clean --if-exists --no-owner --dbname="$PGDATABASE" "$FILE"
echo "Restore selesai dari $FILE"
