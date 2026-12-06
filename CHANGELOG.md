# Changelog

Semua perubahan penting pada backend dicatat di sini.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan versi mengikuti [SemVer](https://semver.org/lang/id/).

Perubahan yang **merusak kontrak API** juga wajib dicatat di `../ojek-desa-docs/api/CONTRACT.md`.

## [Unreleased]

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
