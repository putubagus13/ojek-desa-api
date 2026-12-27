# Changelog

Semua perubahan penting pada backend dicatat di sini.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan versi mengikuti [SemVer](https://semver.org/lang/id/).

Perubahan yang **merusak kontrak API** juga wajib dicatat di `../ojek-desa-docs/api/CONTRACT.md`.

## [Unreleased]

### Added

- Titik bebas dari link peta (FR-ORD-11, ADR-0025). `POST /map-links/resolve` mengubah link Google Maps (penuh, atau pendek `maps.app.goo.gl`/`goo.gl`) menjadi `{ lat, lng, text }`; `text` dari reverse geocode gateway peta sendiri (`null` bila tidak ditemukan). Link pendek diikuti dengan batas SSRF: `redirect: 'manual'`, maksimal 3 lompatan, timeout 5 detik, hanya `https`, tiap host harus ada di allowlist.
- `POST /route-distances`: jarak rute motor dua titik (`{ lat, lng }` atau `{ landmarkId }`) lewat gateway peta; dua patokan ditolak, dan hanya dengan `ROUTING_PROVIDER=maps`.
- Kedua endpoint hanya untuk OWNER/ADMIN dan tidak diaudit (`@SkipAudit()`): badan permintaannya berisi lokasi customer. Link, koordinat, dan URL permintaan tidak masuk log.
- Order menyimpan koordinat titik bebas (`pickupLat/pickupLng/dropLat/dropLng`, migrasi `order_map_points` dengan CHECK rentang dan hanya untuk titik bebas; migrasi `order_map_points_pair_check` menegaskan `lat` dan `lng` harus berpasangan, karena CHECK yang bernilai NULL lolos di PostgreSQL sehingga setengah pasangan sempat diterima). Buat dan ubah order menerima `lat` + `lng` pada titik bebas (patokan tidak boleh); respons `pickup`/`drop` memuat `lat`/`lng` (`null` bila tanpa pin). Mengubah pin saja dicatat "titik peta" dan tidak membuat order dikonfirmasi ulang.
- DM driver yang ditetapkan memuat tombol "📍 Buka titik jemput" dan "📍 Buka titik tujuan" (tautan Google Maps) di atas tombol langkah, selama status `ASSIGNED`/`HEADING_PICKUP`/`ON_TRIP`. Grup Order tidak berubah (NFR-05).
- Kode error baru: `MAP_LINK_INVALID` (400), `ROUTE_UNREACHABLE` (422), `AUTO_DISTANCE_UNAVAILABLE` (422). Kontrak hanya bertambah, tidak ada perubahan yang merusak.

### Changed

- `scripts/docker-push.sh` membangun `linux/arm64` secara bawaan (sebelumnya `linux/amd64`), menyesuaikan server Oracle Cloud Ampere. Server Intel/AMD: `PLATFORM=linux/amd64`. Push berikutnya dengan versi yang sama menimpa tag `amd64` lama di Docker Hub.
- `.env.staging.example`: `ROUTING_BASE_URL` berisi gateway peta `https://maps.ekanovation.my.id` (sebelumnya placeholder `.example` yang lolos validasi tetapi gagal saat hitung ulang jarak). Komentarnya menegaskan nilai ini alamat dasar tanpa path.
- `docker-compose.staging.yml`: layanan `api` meneruskan `ROUTING_PROVIDER` (bawaan `maps`) dan `ROUTING_BASE_URL` (bawaan `https://maps.ekanovation.my.id`) secara eksplisit, supaya `.env.staging` lama yang belum memuat `ROUTING_*` tidak jatuh ke OSRM demo publik (bawaan kode, profil mobil). Tidak mengubah image; berkas compose tidak ikut ke image.
- `.dockerignore`: `.env.example` dan `.env.staging.example` tidak lagi dikecualikan dari pengabaian, jadi tidak ikut ke build context. Image `migrate` dibangun dari tahap `build` yang menjalankan `COPY . .`, sehingga berkas contoh yang sempat terisi nilai asli bisa tertanam di image publik di Docker Hub. Image tidak membutuhkan berkas itu. Nilai asli disimpan di `.env.staging` (diabaikan git).

## [0.9.0] - 2026-12-09

### Added

- Provider routing **`maps`** (`ROUTING_PROVIDER=maps`, ADR-0024): jarak antar patokan dihitung lewat `GET /v1/matrix/moto/{lat,lng;...}` pada gateway peta sendiri, sehingga server tidak perlu menjalankan OSRM atau menyimpan peta. Respons divalidasi (`ok` harus `true` walau HTTP 200, matriks persegi, `null` = tidak terhubung); kegagalan tetap `502 ROUTING_UNAVAILABLE` tanpa mengubah data lama. Mode selalu **motor** (konstanta `ROUTING_MODE = 'moto'`, bukan env): jarak mobil tidak dipakai. Provider `osrm` tidak berubah dan hanya punya profil mobil.
- Layanan `osrm` di `docker-compose.staging.yml` (versi image dikunci `v26.11.0-debian`) dan `scripts/osrm-prepare.sh` untuk memproses peta `.osm.pbf` menjadi data OSRM dengan penggantian folder yang aman. Folder `osrm-data/` dan berkas `*.osm.pbf` masuk `.gitignore`; variabel `OSRM_IMAGE` dan `OSRM_PORT` opsional.
- `scripts/docker-push.sh`: membangun image `linux/amd64` dan mengirimnya ke Docker Hub (`putubagus13/ojek-desa-api` dan `putubagus13/ojek-desa-api-migrate`) dengan tag versi, `sha-<commit>`, dan `latest`.
- `GET /orders/:id/messages` kini juga memberi teks **Info driver** (`DRIVER_INFO`) dan **Driver diganti** (`DRIVER_CHANGED`) (FR-ORD-07).
- Filter `driverId` pada `GET /orders`, untuk riwayat order di profil driver.

### Changed

- Layanan `osrm` di `docker-compose.staging.yml` kini punya profil Compose `osrm` dan menjadi cadangan: tidak menyala kecuali dijalankan dengan `--profile osrm`. `.env.staging.example` memakai `ROUTING_PROVIDER=maps` sebagai bawaan.
- `docker-compose.staging.yml` memakai `image:` dari Docker Hub (variabel `DOCKERHUB_NAMESPACE` dan `IMAGE_TAG` di `.env.staging`), sehingga server tidak perlu kode sumber. `--build` tetap bisa dipakai.

### Fixed

- Image Docker tidak bisa dibangun: corepack bawaan Node 22.12 menolak tanda tangan pnpm, dan `argon2` perlu dikompilasi di versi Node itu.

## [0.8.0] - 2026-12-07

Sprint S7: pengerasan, laporan, dan persiapan rilis.

### Added

- **Rating customer** (FR-ORD-08): `POST /orders/:id/rating` `{ rating: 1..5 }` untuk order `COMPLETED` (admin bershift). Boleh dikoreksi; nilai sama tidak menambah riwayat, perubahan tercatat (`Rating diubah A → B`) dan masuk audit. `rating` tampil di detail order, bukan di kartu.
- **Order terjadwal** (FR-ORD-10): order `CONFIRMED` dengan `scheduledAt` otomatis dibuka ke dispatch otomatis `dispatch.scheduledLeadMin` menit sebelum jemput (bawaan 60), dipindai tiap 30 detik. Jendela minatnya memakai `dispatch.scheduledWindowMin` (bawaan 30 menit) dan ronde ulang mewarisinya. Posting yang gagal dicoba lagi setelah 5 menit. Order wajib transfer yang belum dibayar tidak dibuka.
- **Job idle** (FR-DRV-07): driver `READY` yang tak beraktivitas `driver.idleCheckMin` menit ditanya lewat DM (tombol **Ya, masih standby** / **OFF**); tanpa jawaban dalam `driver.idleAnswerMin` menit status menjadi `UNRESPONSIVE`. Aktivitas apa pun setelah ditanya dihitung sebagai jawaban.
- **Jam tutup layanan** (FR-DRV-08): pengingat 15 menit sebelum `service.closeAt` ke semua driver yang tidak `OFF` (driver `BUSY` diminta menyelesaikan order dulu), lalu driver `READY`/`BREAK`/`UNRESPONSIVE` otomatis `OFF` saat tutup (driver `BUSY` tidak disentuh). Menekan **ON** di luar `service.openAt`–`service.closeAt` ditolak dengan jam bukanya. Driver yang selesai mengantar setelah tutup menjadi `OFF`, bukan `READY`.
- **Laporan** (FR-RPT-01..03, OWNER dan ADMIN): `GET /reports/daily?date=`, `GET /reports/drivers?from&to`, dan `GET /reports/shifts?from&to`. Tanggal menurut `app.timezone`; bawaan hari ini (harian) dan 7 hari terakhir (rentang); rentang terbalik atau lebih dari 93 hari ditolak (`REPORT_RANGE_INVALID`). Laporan driver memuat order selesai, pembatalan oleh driver, rating, jumlah dan kecepatan AMBIL; laporan shift memuat order dibuat, rata-rata waktu konfirmasi, dan konfirmasi lambat (order wajib transfer tidak dihitung).
- **Pengaturan baru**: `dispatch.scheduledLeadMin` (1–1440, bawaan 60) dan `report.slowConfirmMin` (1–240, bawaan 5; grup `report`). Total 20 pengaturan.
- **`JobRun`** (`name`, `dayKey`): klaim harian atomik (`createMany skipDuplicates`) agar job harian seperti pengingat tutup hanya jalan sekali walau ada lebih dari satu instance.
- Kolom `Order.rating` (CHECK 1–5) dan `Driver.idleAskedAt`.
- **Operasional**: `Dockerfile` multi-stage (target `migrate` dan `runtime`, user non-root, healthcheck `/health`), `docker-compose.staging.yml` (Postgres, Redis, migrasi, API; layanan `backup` dan `restore` pada profil `tools`), `.env.staging.example`, `scripts/backup.sh` (pg_dump + arsip unggahan, retensi 14 hari) dan `scripts/restore.sh` (wajib `CONFIRM_RESTORE=yes`).
- E2E alur utama (login → shift → order → dispatch → status → selesai → rating → laporan) untuk jalur otomatis dan manual dengan Kunci Dispatch.
- Kode error baru: `REPORT_RANGE_INVALID`.

### Changed

- Driver yang dilepas (selesai, dibatalkan, order dibatalkan admin) kini kembali `READY` hanya bila punya zona **dan** layanan sedang buka; selain itu `OFF` (`releasedState`).
- `GET /orders/:id` memuat `rating`.

### Notes

- Order terjadwal yang ditetapkan jauh sebelum jemput membuat driver `BUSY` lebih awal dari jemput (batasan PRD; penetapan tetap lewat `assignDriver()` yang sama).
- `lateMinutes` pada laporan shift selalu 0 sampai jadwal shift (FR-SHF-06) dibuat.
- Tombol "ada kendala" di bot tidak termasuk S7.
- Image Docker belum dibangun dan dijalankan di mesin lain; skrip backup/restore sudah diuji terhadap Postgres 16.
- Hosting final belum diputuskan; staging hanya lewat Docker Compose dan runbook.

## [0.7.0] - 2026-12-07

Sprint S6: dispatch manual dan Kunci Dispatch.

### Added

- **Kunci Dispatch** (FR-AUTH-06..08): PIN 6 digit (argon2, terpisah dari password; PIN lemah seperti `123456` atau `111111` ditolak). `PUT /auth/dispatch-key` mengatur PIN sendiri (butuh password), `PUT /users/:id/dispatch-key` mereset PIN user lain (OWNER). `GET /auth/me` memuat `dispatchKey: { set, lockedUntil }`.
- **`POST /auth/elevate`**: menukar PIN dengan _elevation token_ (JWT HS256, scope `dispatch:manual`, berlaku `auth.elevationMinutes`, bawaan 10 menit) yang dikirim di header `X-Elevation-Token`. Hak: OWNER, atau ADMIN dengan `canManualDispatch` dan shift aktif. 5 PIN salah dalam 15 menit mengunci kunci 15 menit (hitungan dalam transaksi dengan row lock) dan mengirim event `auth.dispatch_key_locked` ke OWNER. Token mati bila PIN diubah, izin dicabut, atau kunci terkunci.
- **`@RequireElevation()` + `ElevationGuard`** (guard global terakhir, fail-closed). Aksi yang lewat guard ini ditandai `elevated` di audit log beserta `elevationId`.
- **Dispatch manual** (FR-DSP-01, 02, 04..10): `GET /orders/:id/candidates` (daftar driver `READY` terurut menurut `rankCandidates`, tanpa elevation); `POST /orders/:id/assign`, `take-over`, `reassign`, dan `status` (wajib elevation + `reason`). `take-over` membatalkan ronde otomatis yang sedang terbuka dan menghapus job-nya; `reassign` menukar driver tanpa celah (driver lama dibebaskan, driver baru diklaim, dua event riwayat); `status` memajukan status atas nama driver (`HEADING_PICKUP`, `ON_TRIP`, `COMPLETED`).
- **Mode dispatch global**: `GET /dispatch/mode` (semua peran; mode, siapa dan kapan mengubah, keadaan bot `health` + `lastError` untuk banner) dan `PUT /dispatch/mode` (hanya OWNER, wajib elevation dan alasan). Mode hanya default dan banner; mode tidak berpindah sendiri saat bot bermasalah dan dispatch otomatis tetap bisa dipakai.
- **Realtime**: room `OWNER_ROOM`; event `auth.dispatch_key_locked` (OWNER) dan `dispatch.mode_changed` (semua peran dashboard).
- Env baru: `JWT_ELEVATION_SECRET` (opsional, minimal 32 karakter; bila kosong diturunkan dari `JWT_ACCESS_SECRET`, tetap terpisah sehingga access token tidak bisa dipakai sebagai elevation token). Kode error baru: `DISPATCH_KEY_INVALID/LOCKED/NOT_SET/NOT_ALLOWED/WEAK`, `ELEVATION_REQUIRED/INVALID/EXPIRED`, `DISPATCH_ROUND_OPEN`, `DISPATCH_NO_OPEN_ROUND`, `DISPATCH_SAME_DRIVER`, `DRIVER_NOT_AVAILABLE`.

### Changed

- `assignDriver()` dan `releaseDriver()` diekstrak ke `dispatch-assignment.ts` dan dipakai bersama oleh dispatch otomatis, manual, dan bot (satu jalur penetapan atomik, sesuai CLAUDE.md).
- Redaksi audit kini juga menyamarkan `pin`, `newPin`, `currentPin`, dan `oldPin`.
- `TelegramService` menyimpan `lastError` (alasan gagal kirim terakhir, tanpa token) untuk banner.

### Notes

- Mode global belum mengubah perilaku tombol di dashboard; itu urusan frontend (banner dan default tombol).
- Dispatch otomatis order terjadwal (FR-ORD-10), job idle, dan jam tutup menyusul di S7.

## [0.6.0] - 2026-12-07

Sprint S5: dispatch otomatis.

### Added

- **Dispatch otomatis** (FR-DSP-03): `POST /orders/:id/dispatch` (`mode: AUTO`) membuka ronde, memposting ke Grup Order tanpa data customer, dan mengumpulkan minat lewat tombol AMBIL. Penutupan ronde dan penetapan cepat berjalan sebagai job BullMQ (`jobId` per ronde); ronde dikunci `FOR UPDATE` sehingga job ganda, percobaan ulang, dan penyapu aman.
- **`rankCandidates`** (fungsi murni): zona sama/tetangga/lain, order hari ini, lama menunggu, waktu tap; plus alasan kalah (`LOST_ZONE`, `LOST_ORDERS`, `LOST_WAIT`, `LOST_TIME`) dan aturan order luar zona.
- **Penetapan atomik**: driver `READY → BUSY`, order `WAITING_DRIVER → ASSIGNED`, riwayat, dan ronde `CLOSED` dalam satu transaksi; bila order sudah berubah semuanya dibatalkan.
- **Ronde ulang dan `NO_DRIVER`**: ronde pertama kosong membuka ronde ke-2 (🔔, DM ke 3 teratas); ronde ke-2 kosong memunculkan alert `NO_DRIVER` dan event `dispatch.no_driver`. Ronde ulang yang gagal diposting tetap tercatat sebagai `NO_DRIVER`.
- **Penyapu** tiap 15 detik dan saat start untuk ronde `OPEN` yang job-nya hilang (mis. Redis dikosongkan).
- **Bot**: AMBIL di grup (toast, tanpa balasan di grup), DM rinci ke pemenang, tombol OTW → JEMPUT → SELESAI (idempoten, langkah yang dilompati ditolak), batal oleh driver (`cxl:`; driver dikecualikan dari order itu, ronde baru dibuka), konfirmasi zona `stay:` setelah selesai, dan perintah `/order`.
- **Kartu order** memuat `driver` (`id`, `name`, `plate`), `round` (ronde terbuka untuk timer jendela minat), dan alert `NO_DRIVER`; detail menambah `driverPhone`.
- **Realtime**: `dispatch.round_opened`, `dispatch.interest_added`, `dispatch.assigned`, `dispatch.no_driver` (hanya OWNER/ADMIN). `order.status_changed` dari driver membawa nama driver sebagai pelaku.
- **Jaminan database**: satu ronde `OPEN` per order, satu order aktif per driver, dan order `ASSIGNED`/`HEADING_PICKUP`/`ON_TRIP` wajib punya driver.
- **Redis di `/health`** (503 bila mati, dengan batas waktu 2 detik) dan modul antrean BullMQ.
- Model `DispatchRound`, `DispatchInterest`; enum `DispatchMode`, `RoundStatus`, `InterestResult`.
- Env baru: `TELEGRAM_ORDER_GROUP_ID`, `QUEUE_PREFIX`. Kode error baru: `DISPATCH_ALREADY_OPEN`, `DISPATCH_NOT_AVAILABLE`, `ORDER_GROUP_NOT_CONFIGURED`.
- Dependensi: `@nestjs/bullmq` 11 dan `bullmq` 5 (versi 12 hanya ESM, sedangkan proyek ini CommonJS).

### Changed

- Membatalkan order yang sudah dipegang driver kini membebaskan driver (kembali `READY`, atau `OFF` bila tanpa zona), menutup ronde yang masih terbuka, mengubah pesan grup, dan mengabari driver lewat DM.
- `OrderCard` bertambah `driver` dan `round`, dan tipe alert bertambah `NO_DRIVER` (penambahan; tidak merusak).

### Notes

- Dispatch manual, Kunci Dispatch, dan mode global menyusul di S6; dispatch otomatis order terjadwal (FR-ORD-10), job idle, dan jam tutup di S7.
- Pesan Telegram setelah commit tidak diulang bila gagal (dicatat dan dihitung ke kesehatan bot); keputusan yang sudah sah tidak dibatalkan karena DM gagal.
- Tombol "ada kendala" (`iss:`) belum ada.

## [0.5.0] - 2026-12-07

Sprint S4: driver dan bot dasar.

### Added

- **Driver** (FR-DRV-01..05): `GET/POST /drivers`, `GET/PATCH /drivers/:id`, `POST /drivers/:id/activate`, `POST /drivers/:id/suspend`, panel `GET /drivers/live`. Nomor WhatsApp dan plat diseragamkan; status akun lewat satu fungsi `canTransitionAccount`; suspend otomatis membuat driver OFF dan ditolak selama BUSY.
- **Link aktivasi** (FR-DRV-02, FR-DRV-06): `POST /drivers/:id/activation-link` mengembalikan `link`, `qrCode` (PNG base64 data URL), dan `expiresAt`. Kode acak 24 byte, sekali pakai, 24 jam, disimpan sebagai hash SHA-256; penautan satu UPDATE bersyarat atomik. Membuat ulang melepas tautan Telegram yang ada.
- **Foto driver**: `POST/GET/DELETE /drivers/:id/photo`. Jenis berkas dari isinya (JPEG, PNG, WebP), maksimal 2 MB, nama berkas dari server, dibaca lewat endpoint ber-token. `PAYLOAD_TOO_LARGE` (413) kini menjadi kode galat umum.
- **Bot Telegram** (grammY): `/start <kode>`, `/menu`, `/bantuan`, tombol `on:<zona>`, `zn:<zona>`, `brk`, `off`. Callback dijawab lebih dulu, tombol idempoten, hanya driver `ACTIVE`. Mode `polling` (lokal) dan `POST /telegram/webhook/:secret` (secret di path dan header, dibandingkan waktu-konstan, salah → 404).
- **Kesehatan bot** (FR-DSP-09): tiga kegagalan beruntun (jaringan, 401, 429, 5xx) mengirim `bot.health`; `/health` menampilkan `telegram.bot` (`healthy`, `degraded`, `disabled`) tanpa menggagalkan pemeriksaan.
- **Realtime**: event `driver.status_changed`, `driver.updated`, `bot.health`. Room dipisah per peran: OWNER/ADMIN menerima semua event, COORDINATOR hanya event driver (event order memuat data customer).
- Model `Driver`, enum `DriverAccountStatus`/`DriverWorkStatus`, `Order.driverId` (diisi dispatch di S5). CHECK database: driver READY selalu punya zona; hanya akun ACTIVE yang boleh berstatus kerja selain OFF.
- Env baru: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_MODE`, `TELEGRAM_WEBHOOK_SECRET`, `UPLOAD_DIR`. Nilai kosong untuk variabel Telegram dianggap tidak diisi.
- Kode error baru: `DRIVER_NOT_FOUND`, `DRIVER_PHONE_TAKEN`, `DRIVER_NOT_LINKED`, `DRIVER_STATUS_INVALID`, `DRIVER_BUSY`, `DRIVER_PHOTO_NOT_FOUND`, `PLATE_INVALID`, `FILE_REQUIRED`, `FILE_TYPE_INVALID`, `BOT_NOT_CONFIGURED`, `BOT_UNAVAILABLE`.
- Dependensi: `grammy`, `qrcode` (+ `@types/qrcode`).

### Changed

- **Merusak (sebelum rilis ke klien):** koneksi realtime kini boleh dibuat COORDINATOR (hanya menerima event driver); sebelumnya ditolak `FORBIDDEN_ROLE`.
- `DELETE /zones/:id` juga ditolak untuk zona yang masih dipakai driver; `details` `ZONE_IN_USE` menjadi `{ landmarkCount, orderCount, driverCount }`.

### Notes

- Galat di handler bot dicatat dan webhook tetap dijawab 200, supaya Telegram tidak mengirim ulang update yang sama; driver cukup menekan tombol lagi.
- `/order` di bot, ronde dispatch, job idle, dan jam tutup menyusul (S5–S7). Endpoint untuk status akun `INACTIVE`/`ON_LEAVE` belum ada.
- Foto driver tidak diproses ulang (EXIF/GPS tidak dihapus).

## [0.4.0] - 2026-12-07

Sprint S3: customer, order, dan realtime.

### Added

- **Customer** (FR-CUS-01..03): `GET/POST /customers`, `PATCH /customers/:id`. Nomor WhatsApp dinormalisasi ke `62…` dan unik; pencarian menerima nama atau nomor dalam format apa pun. Customer dibuat otomatis saat order pertamanya.
- **Order** (FR-ORD-01..07): `POST /orders`, `GET /orders` (filter `status`, `date`, `customerId`, `q`; berpaginasi), `GET /orders/:id`, `PATCH /orders/:id`, `POST /orders/:id/confirm`, `/mark-prepaid`, `/cancel`, `GET /orders/:id/events`, `GET /orders/:id/messages`. Kode `YYMMDD-NNN` menurut `app.timezone` (dijaga advisory lock + unique), snapshot tarif/jarak, wajib transfer untuk TITIP di atas batas talangan atau customer `mustPrepay`, jadwal maksimal 30 hari, teks siap salin tanpa nomor telepon.
- **Alur status** dijaga satu fungsi `canTransition`. Setiap aksi memakai UPDATE bersyarat status asal, sehingga dua admin yang bertabrakan tidak saling menimpa (`409 ORDER_STATUS_INVALID`). Order `CONFIRMED` yang diubah (layanan/rute/jarak/tarif/jadwal, atau menjadi terkunci) kembali ke `NEW`.
- **Realtime** (FR-RT-01): Socket.IO namespace `/realtime` dengan autentikasi handshake, hanya OWNER/ADMIN, koneksi diputus saat access token habis. Event `order.created`, `order.updated`, `order.status_changed`, `alert.raised`, `alert.cleared` dikirim setelah transaksi commit.
- **Alert order** (FR-ORD-09): `NOT_HEADING` (`alert.notHeadingMin`) dan `NO_PICKUP` (`alert.noPickupMin`), field `alert` pada kartu order, pemindaian tiap 30 detik. Alert "tidak ada driver" menyusul di S4.
- Model `Customer`, `Order`, `OrderEvent`; enum `OrderStatus`, `ActorType`. Kode error baru: `PHONE_INVALID`, `CUSTOMER_PHONE_TAKEN`, `CUSTOMER_NOT_FOUND`, `ORDER_NOT_FOUND`, `ORDER_ZONE_INVALID`, `SCHEDULE_INVALID`, `ORDER_NOT_EDITABLE`, `ORDER_STATUS_INVALID`, `ORDER_NOT_CANCELLABLE`, `PREPAY_REQUIRED`, `PREPAY_NOT_REQUIRED`, `LANDMARK_IN_USE`.
- Dependensi: `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io`, `@nestjs/schedule`; dev: `socket.io-client` (alasan di ADR-0014).

### Changed

- Menghapus patokan yang dipakai order ditolak (`409 LANDMARK_IN_USE`). `DELETE /zones/:id` kini juga ditolak untuk zona yang dipakai order; `details` `ZONE_IN_USE` menjadi `{ landmarkCount, orderCount }`.
- Audit log menyamarkan nomor telepon (`62812****789`) dan menyensor teks alamat; query string tidak dicatat.

### Notes

- Tidak ada variabel env baru.
- State alert yang sedang menyala disimpan di memori proses; untuk lebih dari satu instance perlu dipindah ke Redis (ADR-0014).

## [0.3.0] - 2026-12-07

Sprint S2: data master, tarif, dan pengaturan.

### Added

- **Tarif** (FR-TRF-02, FR-TRF-03): `POST /tariff/quote` dari pasangan patokan atau jarak manual (`distanceMeters`) untuk titik bebas, dengan rincian dan penanda luar zona. Tarif berupa **tabel harga per kilometer** yang bebas diatur tiap km (`tariff.kmFares`, hingga 100 km) plus `tariff.beyondKmFare` untuk jarak di luar tabel. Nilai bawaan meniru rumus PRD (km 10 = Rp27.500, km 15 = Rp56.500, lonjakan di km 11 dipertahankan sebagai data awal). Fungsi murni `calculateFare` memakai bilangan bulat dan lolos kelima contoh PRD. Layanan TITIP dan MAKAN menyertakan fee dan batas talangan.
- **Pengaturan** (FR-TRF-01, FR-SET-01): `GET`/`PUT /settings` dengan nilai bawaan, batas nilai, dan pemeriksaan antar-pengaturan (tabel tarif tidak boleh turun di km berikutnya, dan semua harga kelipatan `tariff.roundingStep`). Fee talangan Rp2.000 dan batas talangan Rp100.000 bisa diubah. `GET /settings/history` menampilkan catatan perubahan (siapa, kapan, nilai lama → baru, alasan opsional).
- **Zona** (FR-MST-01): `GET/POST /zones`, `PATCH/DELETE /zones/:id`. Relasi tetangga selalu dua arah; zona yang masih punya patokan tidak bisa dihapus.
- **Patokan** (FR-MST-02): `GET/POST /landmarks`, `PATCH/DELETE /landmarks/:id`, koordinat dibulatkan ke 6 desimal, daftar diurutkan alfabet tanpa membedakan huruf.
- **Jarak** (FR-MST-03, FR-MST-04): `POST /landmarks/distances/recompute` (satu permintaan ke OSRM untuk seluruh matriks), `GET`/`PATCH /landmark-distances`. Jarak berarah; koreksi manual tidak tertimpa hitung ulang; layanan routing yang gagal tidak mengubah data.
- Model `AppSetting`, `Zone`, `ZoneNeighbor`, `Landmark`, `LandmarkDistance`, dan enum `ServiceType`.
- `prisma db seed` memuat zona dan patokan dari berkas JSON bila ada (templat: `prisma/seed-data/master-data.example.json`).
- Env baru: `ROUTING_PROVIDER` (hanya `osrm`), `ROUTING_BASE_URL`, `SEED_MASTER_DATA_FILE` (opsional).

### Notes

- Server OSRM publik (bawaan) hanya untuk pengembangan; API mencatat peringatan bila dipakai di production. Prosedur OSRM self-host ada di `../ojek-desa-docs/runbook.md`.
- ORS (OpenRouteService) belum didukung.

## [0.2.0] - 2026-12-06

Sprint S1: auth, user, shift, dan audit.

### Added

- **Auth** (FR-AUTH-01..05): `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`. Access token JWT 15 menit; refresh token acak (hash disimpan di database) dikirim sebagai cookie httpOnly, dirotasi tiap dipakai, dengan deteksi pemakaian ulang.
- Penguncian login: 5 kegagalan per 15 menit per username + IP (`429 LOGIN_LOCKED`), dihitung dari `AuditLog` sehingga tahan restart. Batas laju umum dan khusus login per IP (`@nestjs/throttler`).
- Guard global: login (`@Public()` untuk pengecualian), peran (`@Roles()`, fail-closed bila tidak dideklarasikan), dan shift aktif (`@RequireActiveShift()`).
- **Users** (OWNER): `GET/POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password`. Menonaktifkan akun atau reset password mengakhiri semua sesi. Akun OWNER dilindungi dari perubahan peran/status lewat API.
- **Shifts** (FR-SHF-01..05): `POST /shifts/start`, `/shifts/end` (catatan serah terima wajib), `GET /shifts/current`, `GET /shifts`, `POST /shifts/:id/handover/read`, `POST /shifts/:id/force-end` (OWNER, alasan wajib). Satu shift aktif dijamin partial unique index di database. `/auth/me` memuat `activeShift`.
- **Audit** (FR-AUD-01): setiap aksi tulis user yang login tercatat otomatis dengan IP, alasan, dan kondisi sebelum/sesudah (tanpa data sensitif). `GET /audit-logs` (OWNER, hanya baca).
- Respons sukses dibungkus `{ data, meta? }` (kecuali `/health`); helper paginasi standar.
- Model `RefreshToken`, `AdminShift`, `AuditLog` dan migrasi `auth_shift_audit`.
- `prisma db seed`: akun OWNER pertama, idempoten.
- Env baru: `JWT_ACCESS_SECRET`, `TRUST_PROXY`, `RATE_LIMIT_PER_MINUTE`, `LOGIN_RATE_LIMIT_PER_MINUTE`, `SEED_OWNER_*`. CORS dibatasi ke `APP_URL` dengan credentials.
- Test e2e memakai database terpisah `<nama>_test` (dibuat otomatis).

### Changed

- `JWT_REFRESH_SECRET` pada daftar env PRD tidak dipakai: refresh token berupa string acak, bukan JWT.
- `lateMinutes` pada shift selalu 0 sampai jadwal shift (FR-SHF-06) tersedia.

## [0.1.0] - 2026-12-06

Sprint S0: fondasi backend.

### Added

- Proyek NestJS 11 + TypeScript strict dengan pnpm.
- Docker Compose untuk PostgreSQL 16 dan Redis 7 lokal (port host bisa diganti lewat `POSTGRES_PORT` / `REDIS_PORT`).
- Prisma dengan skema awal `Role` dan `User`, serta migrasi `init`.
- Konfigurasi env tervalidasi zod; aplikasi berhenti dengan pesan jelas bila env salah.
- Logging JSON terstruktur (nestjs-pino) dengan `requestId` (`x-request-id`), serta penyensoran password, PIN, token, dan cookie.
- Header keamanan helmet.
- Swagger/OpenAPI di `/api/docs` (JSON di `/api/docs-json`).
- Endpoint `GET /health` (cek database).
- Format error seragam `{ error: { code, message, details? } }` lewat filter global, dengan pesan Bahasa Indonesia.
- ESLint (aturan `any`, `@ts-ignore`, ukuran fungsi/file, nesting), Prettier, husky, lint-staged, commitlint.
- GitHub Actions CI: lint, format, typecheck, unit test, e2e test, build.
