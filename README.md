# ojek-desa-api

Backend Ojek Desa: REST API untuk dashboard admin, realtime, dan bot Telegram driver.
Dibangun dengan NestJS + TypeScript (strict), Prisma + PostgreSQL, dan Redis.

- Kebutuhan produk: [`../ojek-desa-docs/PRD.md`](../ojek-desa-docs/PRD.md)
- Aturan kode: [`CLAUDE.md`](CLAUDE.md) dan [`../CLAUDE.md`](../CLAUDE.md)
- Status: versi **0.9.0**, Sprint **S0–S7** selesai (auth, data master, order, bot driver, dispatch otomatis dan manual, laporan, operasional). Berikutnya: frontend dan rilis produksi.

## Prasyarat

| Alat           | Versi                                                                           |
| -------------- | ------------------------------------------------------------------------------- |
| Node.js        | 22.12 atau lebih baru (`.nvmrc`; jalankan `nvm use`)                            |
| pnpm           | 10 (versi dikunci di `package.json`; `corepack enable` atau `npm i -g pnpm@10`) |
| Docker Compose | Untuk PostgreSQL dan Redis lokal                                                |

## Setup lokal

```bash
nvm use                        # Node sesuai .nvmrc
pnpm install
cp .env.example .env           # lalu isi JWT_ACCESS_SECRET dan SEED_OWNER_PASSWORD (lihat Konfigurasi)
docker compose up -d           # PostgreSQL + Redis
pnpm prisma migrate dev        # buat tabel
pnpm prisma db seed            # akun OWNER pertama + data master bila berkasnya ada (aman diulang)
pnpm start:dev                 # http://localhost:3000
```

Setelah jalan:

| Alamat                                | Isi                                   |
| ------------------------------------- | ------------------------------------- |
| `http://localhost:3000/health`        | Status layanan (cek database)         |
| `http://localhost:3000/api/docs`      | Swagger UI                            |
| `http://localhost:3000/api/docs-json` | OpenAPI JSON (kontrak untuk frontend) |

Endpoint bisnis memakai prefix `/api/v1`. `/health` dan Swagger berada di luar prefix.
Login pertama memakai `SEED_OWNER_USERNAME` / `SEED_OWNER_PASSWORD` dari `.env`; segera ganti passwordnya.

## Perintah

```bash
pnpm start:dev        # jalan dengan watch
pnpm build            # kompilasi ke dist/
pnpm lint             # ESLint (pnpm lint:fix untuk memperbaiki otomatis)
pnpm format:check     # cek Prettier (pnpm format untuk menulis ulang)
pnpm typecheck        # tsc --noEmit
pnpm test             # unit test
pnpm test:e2e         # e2e (butuh Postgres dari docker compose; memakai database terpisah `<nama>_test`)
pnpm prisma db seed   # akun OWNER pertama
pnpm prisma migrate dev   # migrasi baru saat skema berubah
```

Sebelum membuat PR: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`.

## Konfigurasi

Semua variabel ada di [`.env.example`](.env.example) dan divalidasi dengan zod saat start.
Jika ada yang salah, aplikasi berhenti dan menyebut nama variabelnya (nilainya tidak ditampilkan).

| Variabel                                                | Keterangan                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                              | `development` / `test` / `production`                                                                                                          |
| `PORT`                                                  | Port HTTP (bawaan 3000)                                                                                                                        |
| `APP_URL`                                               | URL frontend                                                                                                                                   |
| `DATABASE_URL`                                          | Koneksi PostgreSQL                                                                                                                             |
| `REDIS_URL`                                             | Koneksi Redis                                                                                                                                  |
| `LOG_LEVEL`                                             | `fatal` ... `trace` / `silent` (bawaan `info`)                                                                                                 |
| `JWT_ACCESS_SECRET`                                     | Kunci access token, minimal 32 karakter acak (`openssl rand -base64 48`). Nilai contoh `change-me…` ditolak di production                      |
| `TRUST_PROXY`                                           | Jumlah reverse proxy tepercaya (`false`, `true`, atau angka). Wajib diisi benar di belakang proxy agar rate limit dan audit memakai IP asli    |
| `RATE_LIMIT_PER_MINUTE` / `LOGIN_RATE_LIMIT_PER_MINUTE` | Batas request per IP per menit (bawaan 120 / 20)                                                                                               |
| `ROUTING_PROVIDER` / `ROUTING_BASE_URL`                 | Layanan rute untuk jarak antar patokan: `maps` (gateway peta sendiri) atau `osrm` (bawaan: OSRM demo publik; **jangan dipakai di production**) |
| `JWT_ELEVATION_SECRET`                                  | Opsional: kunci khusus elevation token (minimal 32 karakter). Bila kosong diturunkan dari `JWT_ACCESS_SECRET`                                  |
| `SEED_MASTER_DATA_FILE`                                 | Opsional: lokasi berkas data master untuk seed (bawaan `prisma/seed-data/master-data.json`)                                                    |
| `SEED_OWNER_USERNAME` / `SEED_OWNER_PASSWORD`           | Hanya dibaca `prisma db seed`                                                                                                                  |

## Struktur

```
src/
├─ main.ts            # bootstrap tipis
├─ app.setup.ts       # helmet, prefix, pipe, filter, Swagger (dipakai juga oleh e2e)
├─ config/            # skema env (zod) dan konfigurasi log
├─ common/            # constants, filters, dan hal lintas modul
├─ prisma/            # PrismaService (satu-satunya akses database)
└─ modules/           # satu folder per modul bisnis: auth, users, shifts, audit, health
prisma/               # schema.prisma, migrasi, dan seed
test/                 # e2e
```

## Format error

Semua error keluar dalam bentuk yang sama, pesan dalam Bahasa Indonesia:

```json
{
  "error": { "code": "VALIDATION_ERROR", "message": "Data yang dikirim tidak valid", "details": [] }
}
```

Untuk error domain, lempar exception NestJS dengan `code`:

```ts
throw new ConflictException({
  code: 'ORDER_ALREADY_ASSIGNED',
  message: 'Order sudah punya driver',
});
```

Error tak terduga selalu menjadi `500 INTERNAL_ERROR` generik; isi aslinya hanya masuk log.

## Autentikasi dan akses

- **Login** (`POST /auth/login`) memberi access token (JWT, 15 menit) di respons dan refresh token (7 hari) sebagai cookie `httpOnly`, `SameSite=Strict`, hanya untuk path `/api/v1/auth`.
- **Refresh token dirotasi** setiap dipakai (`POST /auth/refresh`). Memakai ulang token lama di luar jeda 10 detik dianggap pencurian dan mencabut semua sesi user itu.
- **5 kali login gagal dalam 15 menit** untuk satu kombinasi username + IP mengunci login sementara (`429 LOGIN_LOCKED` dengan `retryAfterSeconds`).
- **Semua endpoint wajib login** kecuali yang bertanda `@Public()`, dan wajib mendeklarasikan `@Roles(...)`. Endpoint tanpa deklarasi ditolak untuk semua orang. Aksi yang butuh shift memakai `@RequireActiveShift()`.
- Akun yang dinonaktifkan atau diubah perannya langsung berlaku (user dibaca ulang dari database di setiap request).
- **Audit:** setiap aksi tulis oleh user yang login tercatat otomatis (`GET /audit-logs`, hanya OWNER). Password dan token tidak pernah tercatat.

| Peran         | Bisa                                                   |
| ------------- | ------------------------------------------------------ |
| `OWNER`       | Kelola akun (`/users`), tutup paksa shift, lihat audit |
| `ADMIN`       | Mulai/akhiri shift, tandai catatan serah terima        |
| `COORDINATOR` | Melihat shift                                          |
| Semua peran   | `/auth/me`, `/shifts/current`, `/shifts`               |

## Data master, tarif, dan pengaturan

Alur menyiapkan data awal:

1. **Isi data master** (zona dan patokan) lewat API, atau lewat berkas seed (di bawah).
2. **Hitung jarak**: `POST /api/v1/landmarks/distances/recompute` (OWNER). Jarak antar patokan dihitung lewat layanan routing (`maps` atau `osrm`, lihat bagian Routing); koreksi yang salah dengan `PATCH /api/v1/landmark-distances` (tidak tertimpa hitung ulang).
3. **Atur tarif** di `PUT /api/v1/settings` (OWNER). Perubahan langsung berlaku untuk quote berikutnya, dan riwayatnya (siapa, kapan, nilai lama → baru, alasan) ada di `GET /api/v1/settings/history`.
4. **Minta tarif**: `POST /api/v1/tariff/quote` dengan pasangan patokan, atau `distanceMeters` untuk titik bebas.

### Tarif per kilometer

Tarif disimpan sebagai **tabel harga tiap kilometer** (`tariff.kmFares`): elemen pertama untuk jarak sampai 1 km, kedua untuk di atas 1 sampai 2 km, dan seterusnya (sampai 100 km). Jarak dibulatkan ke atas ke km penuh (3,001 km ditagih sebagai km ke-4). Tiap km bebas diberi harga sendiri, tanpa pola pita tertentu. Di luar ujung tabel dipakai harga km terakhir ditambah `tariff.beyondKmFare` per km tambahan.

Nilai bawaan meniru rumus PRD 6.3: km 1–3 Rp10.000, km 4–10 naik Rp2.500 per km (km ke-10 = **Rp27.500**), lalu km 11 ke atas = km × Rp3.750 dibulatkan ke atas ke Rp500 (km ke-15 = Rp56.500). Jadi **lonjakan di km ke-11 (Rp27.500 → Rp41.500) ada di nilai bawaan**; OWNER dapat memperhalusnya dengan mengubah tabel:

```bash
curl -X PUT "$API/api/v1/settings" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{
  "values": { "tariff.kmFares": [10000,10000,10000,12500,15000,17500,20000,22500,25000,27500,30000,32500] },
  "reason": "Haluskan tarif di atas 10 km"
}'
```

Aturan tabel: harga tidak boleh turun di km berikutnya, dan semua harga kelipatan `tariff.roundingStep` (bawaan Rp500) supaya harga yang diketik persis yang dibayar customer. Kirim seluruh tabel (menggantikan yang lama); perubahannya (tabel lama → baru, siapa, kapan, alasan) tercatat di `GET /settings/history`. `tariff.zoneLimitMeters` hanya menandai order **luar zona** (untuk dispatch) dan tidak memengaruhi harga. Fee talangan Rp2.000 dan batas Rp100.000 ada di `tariff.talanganFee` dan `tariff.talanganLimit`.

### Berkas data master untuk seed

Salin contohnya lalu isi dengan data desa:

```bash
cp prisma/seed-data/master-data.example.json prisma/seed-data/master-data.json
pnpm prisma db seed
```

Yang dibutuhkan:

| Data        | Isi                                                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Zona**    | `code` singkat unik (huruf/angka, maks 4; dipakai di tombol bot), `name`, dan `neighbors` (kode zona yang berbatasan langsung; relasinya otomatis dua arah) |
| **Patokan** | `name`, `lat` dan `lng` (tekan lama lokasi di Google Maps atau klik kanan di OpenStreetMap lalu salin koordinatnya), dan `zone` (kode zona)                 |

Tips: pilih titik di tepi jalan yang bisa dilalui motor karena jarak dihitung lewat rute jalan; sertakan tempat yang sering disebut customer (pasar, sekolah, puskesmas, balai desa, warung besar, pangkalan ojek); setiap zona minimal punya satu patokan. Seed aman diulang: data yang sudah ada diperbarui dan yang tidak ada di berkas **tidak dihapus**. Kesalahan isi berkas (kode dobel, tetangga tak dikenal, koordinat 0,0) dilaporkan sekaligus dan seed berhenti. Jarak tidak diisi seed; hitung lewat langkah 2.

## Customer, order, dan realtime

- **Customer** (`/customers`): dicari dengan nama atau nomor WhatsApp. Nomor dinormalisasi ke `62…` (`0812…`, `+62 812…`, dan `812…` dianggap sama). Customer juga dibuat otomatis saat order pertamanya.
- **Order** (`/orders`): jemput dan tujuan berupa patokan (jarak dari tabel) atau titik bebas (jarak manual). Tarif dan jarak disimpan sebagai snapshot. Kode `YYMMDD-NNN` menurut `app.timezone`. Status berjalan lewat `confirm` → (dispatch, S4) → selesai, atau `cancel` dengan alasan. Order TITIP di atas batas talangan atau milik customer `mustPrepay` terkunci sampai `mark-prepaid`. Setiap perubahan tercatat di `GET /orders/{id}/events`, dan `GET /orders/{id}/messages` memberi teks siap salin ke WhatsApp.
- **Alert** order (FR-ORD-09): `NOT_HEADING` dan `NO_PICKUP` menyala bila order terlalu lama di status itu (batas `alert.notHeadingMin`, `alert.noPickupMin`). Dipindai tiap 30 detik dan tampil di field `alert` pada kartu order.
- **Realtime** (Socket.IO, namespace `/realtime`): hanya OWNER/ADMIN, token dikirim di handshake (`auth: { token }`), koneksi putus saat access token habis. Event: `order.created`, `order.updated`, `order.status_changed`, `alert.raised`, `alert.cleared`. Detail dan aturan sambung ulang: `../ojek-desa-docs/api/CONTRACT.md`.

Mencoba realtime dari terminal (setelah login dan mengambil `accessToken`):

```bash
node -e "require('socket.io-client').io('http://localhost:3000/realtime',{auth:{token:process.env.TOKEN}}).onAny((e,p)=>console.log(e,JSON.stringify(p)))"
```

## Driver dan bot Telegram

- **Driver** (`/drivers`): OWNER menambah dan mengubah data driver (nama, nomor WhatsApp, kendaraan, plat), mengaktifkan atau menangguhkan. OWNER dan ADMIN membaca daftar. Panel `GET /drivers/live` dibuka semua peran dashboard dan tidak memuat nomor telepon.
- **Foto driver**: `POST /drivers/:id/photo` (multipart, field `file`; JPEG/PNG/WebP, maksimal 2 MB). Jenis berkas dicek dari isinya, nama dari klien tidak dipakai. Foto dibaca lewat `GET /drivers/:id/photo` yang butuh token (ambil sebagai blob). Berkas disimpan di `UPLOAD_DIR` (bawaan `uploads/`); folder ini berisi data pribadi dan harus ikut dibackup.
- **Link aktivasi**: `POST /drivers/:id/activation-link` mengembalikan `link` (`https://t.me/<bot>?start=<kode>`) dan `qrCode` (PNG base64 sebagai data URL). Sekali pakai, berlaku 24 jam, dan hanya tampil di respons itu (database hanya menyimpan hash). Membuat ulang mematikan link lama dan melepas tautan Telegram yang ada.
- **Alur akun**: `PENDING_ACTIVATION` → driver membuka link di Telegram → `LINKED` → OWNER `activate` → `ACTIVE`. Hanya driver `ACTIVE` yang bisa memakai tombol bot.
- **Bot** (`/start`, `/menu`, `/bantuan`): tombol ON di zona, pindah zona, istirahat, dan OFF mengubah status kerja driver dan langsung muncul di panel lewat event `driver.status_changed`.

### Menjalankan bot di lokal

1. Buat bot **uji** lewat [@BotFather](https://t.me/BotFather) (jangan pakai bot produksi) dan salin tokennya.
2. Isi `.env`: `TELEGRAM_BOT_TOKEN=<token>` dan `TELEGRAM_MODE=polling`. Tanpa token, API tetap jalan dan bot nonaktif.
3. Jalankan `pnpm start:dev`. Buat driver (`POST /drivers`), minta `POST /drivers/:id/activation-link`, buka link-nya dari Telegram, lalu `POST /drivers/:id/activate`.
4. Ketik `/menu` di chat dengan bot. `GET /health` menampilkan keadaan bot (`healthy`, `degraded`, atau `disabled`) tanpa membuat `/health` gagal.

Produksi memakai `TELEGRAM_MODE=webhook` dengan `TELEGRAM_WEBHOOK_SECRET`; cara mendaftarkan webhook ada di `../ojek-desa-docs/runbook.md`.

## Dispatch otomatis

Alur (FR-DSP-03): admin menekan **Kirim ke driver** → `POST /orders/:id/dispatch` `{ "mode": "AUTO" }`.

1. Order `CONFIRMED` menjadi `WAITING_DRIVER`, dan bot memposting ke **Grup Order** (nomor order, layanan, zona, nama patokan, jarak, tarif). Nomor dan alamat customer **tidak** dikirim ke grup.
2. Driver `READY` menekan **AMBIL** di grup (dijawab toast, tanpa balasan di grup). Jendela minat `dispatch.windowSec` (30 dtk); bila hanya satu peminat, ditetapkan setelah `dispatch.fastAssignSec` (10 dtk).
3. Pemenang dipilih menurut `rankCandidates`: zona sama → tetangga → lain, lalu order hari ini paling sedikit, lalu paling lama menunggu, lalu paling cepat menekan. Order luar zona hanya dilayani bila sisa driver `READY` cukup (`dispatch.minReadyForOutOfZone`).
4. Penetapan atomik (driver → `BUSY`, order → `ASSIGNED`, riwayat, ronde `CLOSED`). Pemenang menerima DM rinci (nomor dan alamat customer) dengan tombol **OTW → JEMPUT → SELESAI**; yang kalah menerima alasannya.
5. Tanpa peminat: ronde diulang sekali (tanda 🔔 dan DM ke 3 driver teratas), lalu alert `NO_DRIVER` di kartu order. Admin bisa mengirim ulang.

Driver bisa membatalkan sebelum `ON_TRIP` (tombol per alasan): order dicarikan driver lain dan driver itu tidak ditawari lagi untuk order tersebut. Admin yang membatalkan order yang sudah ditetapkan otomatis membebaskan driver.

**Redis wajib** (BullMQ): jendela minat yang sedang berjalan tetap ditutup setelah API restart, dan penyapu 15 detik menutup ronde yang job-nya hilang. `GET /health` melaporkan Redis (503 bila mati) dan keadaan bot.

Konfigurasi: `TELEGRAM_ORDER_GROUP_ID` (id supergrup `-100…`; bot harus admin; matikan izin anggota mengirim pesan), `QUEUE_PREFIX` (opsional). Tanpa bot atau grup, dispatch menjawab `503`.

Perintah driver di chat pribadi: `/menu`, `/order` (order berjalan dan ringkasan hari ini), `/bantuan`.

## Dispatch manual dan Kunci Dispatch

Cadangan bila bot bermasalah (FR-DSP-04..10). Memilih driver sendiri adalah aksi sensitif, jadi dilindungi **Kunci Dispatch**.

1. User berhak (OWNER, atau ADMIN dengan `canManualDispatch` dan shift aktif) mengatur PIN 6 digit: `PUT /auth/dispatch-key` `{ password, newPin }`. OWNER bisa mereset PIN orang lain: `PUT /users/:id/dispatch-key`.
2. Sebelum aksi manual: `POST /auth/elevate` `{ pin }` → `{ elevationToken, expiresAt }`. Kirim di header `X-Elevation-Token` (simpan di memori frontend, bukan localStorage). Token berlaku 10 menit (`auth.elevationMinutes`) dan tidak memperpanjang sesi login.
3. 5 PIN salah dalam 15 menit mengunci kunci 15 menit; OWNER mendapat event `auth.dispatch_key_locked`. Mengubah PIN, mencabut izin, atau shift berakhir mematikan token yang beredar.

| Endpoint                     | Elevation | Fungsi                                                                       |
| ---------------------------- | --------- | ---------------------------------------------------------------------------- |
| `GET /orders/:id/candidates` | tidak     | Driver `READY` terurut menurut aturan dispatch                               |
| `POST /orders/:id/assign`    | ya        | Menetapkan driver pada order `CONFIRMED`/`WAITING_DRIVER`                    |
| `POST /orders/:id/take-over` | ya        | Mengambil alih order yang sedang dalam ronde otomatis (ronde dibatalkan)     |
| `POST /orders/:id/reassign`  | ya        | Mengganti driver sebelum `ON_TRIP`; driver lama dibebaskan                   |
| `POST /orders/:id/status`    | ya        | Memajukan status atas nama driver (`HEADING_PICKUP`, `ON_TRIP`, `COMPLETED`) |
| `GET /dispatch/mode`         | tidak     | Mode global + keadaan bot untuk banner                                       |
| `PUT /dispatch/mode`         | ya, OWNER | Mengubah mode global (`AUTO` / `MANUAL`)                                     |

Semua aksi manual wajib `reason` (3–200 karakter), tercatat di audit log (`elevated: true`), dan memakai `assignDriver()` yang sama dengan dispatch otomatis. Mode global hanya default dan banner: tidak berpindah sendiri saat bot bermasalah, dan dispatch otomatis tetap bisa dipakai.

**Lupa PIN / kunci terkunci:** lihat bagian "Kunci Dispatch" di `../ojek-desa-docs/runbook.md`.

## Pekerjaan terjadwal, rating, dan laporan

- **Order terjadwal** (FR-ORD-10): order `CONFIRMED` ber-`scheduledAt` dibuka sendiri ke dispatch otomatis `dispatch.scheduledLeadMin` menit sebelum jemput (jendela minat `dispatch.scheduledWindowMin`). Dipindai tiap 30 detik; posting grup yang gagal dicoba lagi setelah 5 menit.
- **Cek idle** (FR-DRV-07): driver `READY` yang diam `driver.idleCheckMin` menit ditanya lewat DM; tanpa jawaban dalam `driver.idleAnswerMin` menit menjadi `UNRESPONSIVE`.
- **Jam layanan** (FR-DRV-08): `service.openAt`–`service.closeAt` menurut `app.timezone`. Pengingat 15 menit sebelum tutup, lalu driver `READY`/`BREAK`/`UNRESPONSIVE` otomatis `OFF`; **ON** di luar jam ditolak bot. Job harian diklaim lewat tabel `JobRun` sehingga tidak ganda.
- **Rating** (FR-ORD-08): `POST /orders/:id/rating` `{ rating: 1..5 }` pada order selesai; boleh dikoreksi.
- **Laporan** (FR-RPT-01..03, OWNER/ADMIN): `GET /reports/daily?date=`, `GET /reports/drivers?from&to`, `GET /reports/shifts?from&to`. Tanggal `YYYY-MM-DD` menurut `app.timezone`; rentang bawaan 7 hari terakhir, maksimal 93 hari. Batas "konfirmasi lambat" di laporan shift: `report.slowConfirmMin`.

Semua pemindai berkala (`@Interval`) berjalan di dalam proses API dan mencatat galat ke log tanpa menghentikan aplikasi.

## Deploy staging dan backup

Staging memakai satu mesin Docker; hosting final belum diputuskan. Langkah lengkap, pendaftaran webhook, dan panduan uji ada di `../ojek-desa-docs/runbook.md`.

```bash
cp .env.staging.example .env.staging     # isi JWT_ACCESS_SECRET, POSTGRES_PASSWORD, token bot, dll.
docker compose -f docker-compose.staging.yml --env-file .env.staging pull    # image dari Docker Hub (isi IMAGE_TAG)
docker compose -f docker-compose.staging.yml --env-file .env.staging up -d
docker compose -f docker-compose.staging.yml --env-file .env.staging run --rm migrate pnpm prisma db seed   # sekali, akun OWNER
curl http://127.0.0.1:3000/health
```

`migrate` menjalankan `prisma migrate deploy` sebelum API start. Port API hanya terbuka di `127.0.0.1`; pasang reverse proxy (TLS) di depannya dan isi `TRUST_PROXY=2` (proxy TLS dan nginx dashboard).

### Routing

Jarak antar patokan dihitung dengan **satu permintaan matriks** ke layanan routing (ADR-0012, ADR-0024). Pilih providernya di `.env.staging`:

- **`maps` (jalur utama):** gateway peta sendiri, tanpa menjalankan OSRM atau menyimpan peta di server. Isi `ROUTING_PROVIDER=maps` dan `ROUTING_BASE_URL=https://maps.ekanovation.my.id` (alamat dasar **tanpa path**; API menambahkan `/v1/matrix/moto/...` sendiri, dan `/v1/meta` hanya untuk pemeriksaan manual). Keduanya sudah terisi di `.env.staging.example` dan menjadi bawaan `docker-compose.staging.yml`. Jarak **selalu dihitung untuk motor**; tidak ada pilihan mode. Kontraknya ada di `../ojek-desa-docs/api/routing-maps-matrix.md`.
- **`osrm` (cadangan):** OSRM sendiri. Catatan: OSRM hanya punya profil **mobil**, jadi jaraknya tidak sesuai aturan "motor saja"; pakai hanya sebagai darurat. Layanan `osrm` di `docker-compose.staging.yml` memakai profil Compose, jadi **tidak menyala** kecuali diminta (`--profile osrm`). Datanya dibuat dari peta `.osm.pbf` (Geofabrik); satu jaringan dengan API, jadi `ROUTING_BASE_URL=http://osrm:5000`:

```bash
./scripts/osrm-prepare.sh /path/ke/sumatra.osm.pbf   # sekali, dan saat memperbarui peta
docker compose -f docker-compose.staging.yml --env-file .env.staging --profile osrm up -d osrm
```

Skrip memeriksa disk/RAM, menulis ke folder sementara, dan baru menggantikan `osrm-data/` bila ketiga tahap berhasil (folder lama jadi `osrm-data.lama`). Versi image OSRM dikunci (`v26.11.0-debian`) karena data hanya terbaca oleh versi yang sama. Peta Sumatra butuh RAM beberapa GB saat diproses; sebaiknya dilakukan di server. Rincian dan pemecahan masalah: `../ojek-desa-docs/runbook.md` (Routing).

### Mengirim image ke Docker Hub

Server memakai image dari Docker Hub, jadi kode sumber tidak perlu ada di server (cukup `docker-compose.staging.yml`, `scripts/`, dan `.env.staging`). Dari laptop, setelah `docker login` (access token read & write) dan semua perubahan di-commit:

```bash
./scripts/docker-push.sh               # build linux/arm64 + push: tag <versi>, sha-<commit>, latest
PLATFORM=linux/amd64 ./scripts/docker-push.sh  # untuk server Intel/AMD
./scripts/docker-push.sh --build-only  # hanya build ke Docker lokal, tanpa push
```

Ada dua image: `putubagus13/ojek-desa-api` (target `runtime`) dan `putubagus13/ojek-desa-api-migrate` (target `migrate`, untuk migrasi dan seed). Namespace diubah dengan `DOCKERHUB_NAMESPACE`. Di server, isi `IMAGE_TAG` di `.env.staging` dengan tag versi atau sha (bukan `latest`) supaya rollback cukup mengganti tag.

Backup harian (NFR-08): `scripts/backup.sh` membuat `pg_dump` dan arsip folder unggahan di `BACKUP_DIR`, menyimpan 14 hari. Jadwalkan dari cron host:

```cron
0 2 * * * cd /opt/ojek-desa/ojek-desa-api && docker compose -f docker-compose.staging.yml --env-file .env.staging run --rm backup
```

Pulihkan dengan `CONFIRM_RESTORE=yes docker compose -f docker-compose.staging.yml --env-file .env.staging run --rm restore /backups/<berkas>.dump` (menimpa database).

## Pemecahan masalah

- **Server uji lama masih berjalan di port 3000** (permintaan dijawab build lama, mis. `404` pada rute baru). Cek dengan `lsof -nP -iTCP:3000 -sTCP:LISTEN`, lalu hentikan proses `node dist/main` yang tersisa. Saat uji manual, jalankan dengan `PORT=3100` agar tidak bentrok.
- **`ROUTING_UNAVAILABLE` saat hitung ulang jarak.** Layanan routing tidak terjangkau atau menolak permintaan (mis. koordinat patokan salah sehingga jauh dari jalan; pada uji 2026-12-09 satu titik di perairan terbuka membuat gateway `maps` menjawab `ok:false` untuk seluruh matriks). Alasan teknisnya ada di log API; lihat bagian Routing di `../ojek-desa-docs/runbook.md`.

- **`pnpm install` sukses tetapi aplikasi/test crash (`Segmentation fault`, kode 139) di macOS.** Binary prebuilt `argon2` tidak cocok dengan mesin tertentu. Kompilasi dari source: `npm_config_build_from_source=true pnpm rebuild argon2` (butuh Xcode Command Line Tools).
- **Port 5432 atau 6379 sudah dipakai proyek lain.** Isi `POSTGRES_PORT` / `REDIS_PORT` di `.env`, lalu samakan port di `DATABASE_URL` / `REDIS_URL`, dan jalankan ulang `docker compose up -d`.
- **`Authentication failed` dari Prisma.** Kemungkinan port Postgres dipakai server lain dengan kredensial berbeda (lihat poin di atas).
- **Commit ditolak.** Pesan commit harus mengikuti Conventional Commits, mis. `feat(dispatch): add manual assign with elevation`.
- **Hook git tidak menemukan `pnpm`** (commit dari aplikasi GUI). Pastikan `pnpm` ada di PATH yang dipakai aplikasi tersebut, atau commit dari terminal.

## Dokumen terkait

Keputusan teknis ada di `../ojek-desa-docs/adr/`, cara operasional di `../ojek-desa-docs/runbook.md`.
Perubahan yang merusak kontrak API dicatat di [`CHANGELOG.md`](CHANGELOG.md) dan `../ojek-desa-docs/api/CONTRACT.md`.
