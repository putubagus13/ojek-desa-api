# ojek-desa-api

Backend Ojek Desa: REST API untuk dashboard admin, realtime, dan bot Telegram driver.
Dibangun dengan NestJS + TypeScript (strict), Prisma + PostgreSQL, dan Redis.

- Kebutuhan produk: [`../ojek-desa-docs/PRD.md`](../ojek-desa-docs/PRD.md)
- Aturan kode: [`CLAUDE.md`](CLAUDE.md) dan [`../CLAUDE.md`](../CLAUDE.md)
- Status: Sprint **S0** (fondasi). Fitur bisnis dimulai dari S1.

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
cp .env.example .env           # sesuaikan bila perlu
docker compose up -d           # PostgreSQL + Redis
pnpm prisma migrate dev        # buat tabel
pnpm start:dev                 # http://localhost:3000
```

Setelah jalan:

| Alamat                                | Isi                                   |
| ------------------------------------- | ------------------------------------- |
| `http://localhost:3000/health`        | Status layanan (cek database)         |
| `http://localhost:3000/api/docs`      | Swagger UI                            |
| `http://localhost:3000/api/docs-json` | OpenAPI JSON (kontrak untuk frontend) |

Endpoint bisnis memakai prefix `/api/v1`. `/health` dan Swagger berada di luar prefix.

## Perintah

```bash
pnpm start:dev        # jalan dengan watch
pnpm build            # kompilasi ke dist/
pnpm lint             # ESLint (pnpm lint:fix untuk memperbaiki otomatis)
pnpm format:check     # cek Prettier (pnpm format untuk menulis ulang)
pnpm typecheck        # tsc --noEmit
pnpm test             # unit test
pnpm test:e2e         # e2e (butuh Postgres dari docker compose)
pnpm prisma migrate dev   # migrasi baru saat skema berubah
```

Sebelum membuat PR: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`.

## Konfigurasi

Semua variabel ada di [`.env.example`](.env.example) dan divalidasi dengan zod saat start.
Jika ada yang salah, aplikasi berhenti dan menyebut nama variabelnya (nilainya tidak ditampilkan).

| Variabel       | Keterangan                                     |
| -------------- | ---------------------------------------------- |
| `NODE_ENV`     | `development` / `test` / `production`          |
| `PORT`         | Port HTTP (bawaan 3000)                        |
| `APP_URL`      | URL frontend                                   |
| `DATABASE_URL` | Koneksi PostgreSQL                             |
| `REDIS_URL`    | Koneksi Redis                                  |
| `LOG_LEVEL`    | `fatal` ... `trace` / `silent` (bawaan `info`) |

## Struktur

```
src/
├─ main.ts            # bootstrap tipis
├─ app.setup.ts       # helmet, prefix, pipe, filter, Swagger (dipakai juga oleh e2e)
├─ config/            # skema env (zod) dan konfigurasi log
├─ common/            # constants, filters, dan hal lintas modul
├─ prisma/            # PrismaService (satu-satunya akses database)
└─ modules/           # satu folder per modul bisnis (mulai S1)
prisma/               # schema.prisma dan migrasi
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

## Pemecahan masalah

- **Port 5432 atau 6379 sudah dipakai proyek lain.** Isi `POSTGRES_PORT` / `REDIS_PORT` di `.env`, lalu samakan port di `DATABASE_URL` / `REDIS_URL`, dan jalankan ulang `docker compose up -d`.
- **`Authentication failed` dari Prisma.** Kemungkinan port Postgres dipakai server lain dengan kredensial berbeda (lihat poin di atas).
- **Commit ditolak.** Pesan commit harus mengikuti Conventional Commits, mis. `feat(dispatch): add manual assign with elevation`.
- **Hook git tidak menemukan `pnpm`** (commit dari aplikasi GUI). Pastikan `pnpm` ada di PATH yang dipakai aplikasi tersebut, atau commit dari terminal.

## Dokumen terkait

Keputusan teknis ada di `../ojek-desa-docs/adr/`, cara operasional di `../ojek-desa-docs/runbook.md`.
Perubahan yang merusak kontrak API dicatat di [`CHANGELOG.md`](CHANGELOG.md) dan `../ojek-desa-docs/api/CONTRACT.md`.
