# CLAUDE.md — ojek-desa-api (Backend)

Aturan umum ada di `../CLAUDE.md`. PRD: `../ojek-desa-docs/PRD.md` (bagian 6–13 paling relevan).

## Stack
NestJS + TypeScript strict · Prisma + PostgreSQL · BullMQ + Redis · Socket.IO · grammY (bot Telegram) ·
nestjs-zod · @nestjs/passport + passport-jwt + @nestjs/jwt · argon2 · helmet · @nestjs/throttler ·
@nestjs/schedule · nestjs-pino · @nestjs/swagger · @nestjs/terminus · date-fns(-tz) · Jest + Supertest.

## Struktur
- Modul: `src/modules/<modul>/{<modul>.module.ts, .controller.ts, .service.ts, dto/, *.rules.ts, *.spec.ts}`.
- Hal lintas modul di `src/common/` (constants, decorators, guards, filters, interceptors, utils).
- Prisma hanya diakses lewat `PrismaService` di dalam service.

## Aturan khusus backend
- Controller tipis: validasi → service → respons. Tidak ada query di controller.
- Aturan bisnis = fungsi murni dengan unit test: `tariff.calculator.ts`, `order-status.rules.ts`, `dispatch.ranking.ts`.
- DTO memakai skema zod + `createZodDto`. Setiap endpoint punya deskripsi dan contoh Swagger (ini kontrak frontend).
- Perubahan multi-tabel memakai `prisma.$transaction`.
- Penetapan driver atomik: `updateMany` dengan kondisi status, lalu cek `count`. Pakai satu fungsi `assignDriver()` untuk otomatis dan manual.
- Job BullMQ dan callback bot harus idempoten (`jobId = roundId`, cek status sebelum mengubah).
- Endpoint wajib punya guard eksplisit. `@Public()` hanya untuk yang memang publik.
- Aksi manual dispatch: `ElevationGuard` + `reason` wajib + tulis `AuditLog`.
- Error: exception NestJS dengan `{ code, message }`, misalnya `ORDER_ALREADY_ASSIGNED`. Pesan dalam Bahasa Indonesia.
- Semua pesan Telegram dikirim lewat `TelegramService`. Callback dijawab (`answerCallbackQuery`) < 1 detik.
- Perubahan kontrak API yang merusak: catat di `CHANGELOG.md` dan `../ojek-desa-docs/api/CONTRACT.md`.

## Perintah
```
pnpm install
docker compose up -d
pnpm prisma migrate dev
pnpm prisma db seed
pnpm start:dev          # Swagger: http://localhost:3000/api/docs
pnpm lint && pnpm typecheck && pnpm test
pnpm test:e2e
```

## Bot di lokal
`TELEGRAM_MODE=polling` (tanpa webhook). Pakai bot dan grup uji, jangan bot produksi.
