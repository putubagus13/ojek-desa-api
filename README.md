# ojek-desa-api

Backend Ojek Desa: REST API untuk dashboard admin, realtime, dan bot Telegram driver.
Dibangun dengan NestJS + TypeScript (strict), Prisma + PostgreSQL, dan Redis.

- Kebutuhan produk: [`../ojek-desa-docs/PRD.md`](../ojek-desa-docs/PRD.md)
- Aturan kode: [`CLAUDE.md`](CLAUDE.md) dan [`../CLAUDE.md`](../CLAUDE.md)
- Status: Sprint **S1** selesai (auth, user, shift, audit). Berikutnya S2 (data master & tarif).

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
pnpm prisma db seed            # akun OWNER pertama (aman dijalankan berulang)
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

| Variabel                                                | Keterangan                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                              | `development` / `test` / `production`                                                                                                       |
| `PORT`                                                  | Port HTTP (bawaan 3000)                                                                                                                     |
| `APP_URL`                                               | URL frontend                                                                                                                                |
| `DATABASE_URL`                                          | Koneksi PostgreSQL                                                                                                                          |
| `REDIS_URL`                                             | Koneksi Redis                                                                                                                               |
| `LOG_LEVEL`                                             | `fatal` ... `trace` / `silent` (bawaan `info`)                                                                                              |
| `JWT_ACCESS_SECRET`                                     | Kunci access token, minimal 32 karakter acak (`openssl rand -base64 48`). Nilai contoh `change-me…` ditolak di production                   |
| `TRUST_PROXY`                                           | Jumlah reverse proxy tepercaya (`false`, `true`, atau angka). Wajib diisi benar di belakang proxy agar rate limit dan audit memakai IP asli |
| `RATE_LIMIT_PER_MINUTE` / `LOGIN_RATE_LIMIT_PER_MINUTE` | Batas request per IP per menit (bawaan 120 / 20)                                                                                            |
| `SEED_OWNER_USERNAME` / `SEED_OWNER_PASSWORD`           | Hanya dibaca `prisma db seed`                                                                                                               |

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

## Pemecahan masalah

- **`pnpm install` sukses tetapi aplikasi/test crash (`Segmentation fault`, kode 139) di macOS.** Binary prebuilt `argon2` tidak cocok dengan mesin tertentu. Kompilasi dari source: `npm_config_build_from_source=true pnpm rebuild argon2` (butuh Xcode Command Line Tools).
- **Port 5432 atau 6379 sudah dipakai proyek lain.** Isi `POSTGRES_PORT` / `REDIS_PORT` di `.env`, lalu samakan port di `DATABASE_URL` / `REDIS_URL`, dan jalankan ulang `docker compose up -d`.
- **`Authentication failed` dari Prisma.** Kemungkinan port Postgres dipakai server lain dengan kredensial berbeda (lihat poin di atas).
- **Commit ditolak.** Pesan commit harus mengikuti Conventional Commits, mis. `feat(dispatch): add manual assign with elevation`.
- **Hook git tidak menemukan `pnpm`** (commit dari aplikasi GUI). Pastikan `pnpm` ada di PATH yang dipakai aplikasi tersebut, atau commit dari terminal.

## Dokumen terkait

Keputusan teknis ada di `../ojek-desa-docs/adr/`, cara operasional di `../ojek-desa-docs/runbook.md`.
Perubahan yang merusak kontrak API dicatat di [`CHANGELOG.md`](CHANGELOG.md) dan `../ojek-desa-docs/api/CONTRACT.md`.
