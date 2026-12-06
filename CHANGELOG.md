# Changelog

Semua perubahan penting pada backend dicatat di sini.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan versi mengikuti [SemVer](https://semver.org/lang/id/).

Perubahan yang **merusak kontrak API** juga wajib dicatat di `../ojek-desa-docs/api/CONTRACT.md`.

## [Unreleased]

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
