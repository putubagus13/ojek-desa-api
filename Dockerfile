# syntax=docker/dockerfile:1
# Image API Ojek Desa. Dua target:
#   migrate : berisi pnpm + prisma CLI untuk `prisma migrate deploy` dan `prisma db seed`
#   runtime : menjalankan `node dist/main` sebagai user non-root (target bawaan, terakhir)

FROM node:22.12-bookworm-slim AS base
WORKDIR /app
# Prisma membutuhkan openssl; corepack memakai versi pnpm dari `packageManager` di package.json.
# Corepack bawaan Node 22.12 diganti karena kunci tanda tangan npm yang dikenalnya sudah usang
# ("Cannot find matching keyid").
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && apt-get clean \
  && npm install --global corepack@0.34.0 \
  && corepack enable
# Husky hanya untuk git hook developer; tidak ada .git di dalam image.
ENV HUSKY=0

FROM base AS build
# Biner argon2 siap pakai segfault di Node 22.12, sehingga pemasangnya mengompilasi dari sumber dan
# butuh alat ini. Hanya di tahap build; image runtime tidak ikut memuatnya.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && apt-get clean
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm prisma generate && pnpm build

FROM build AS migrate
ENV NODE_ENV=production
CMD ["pnpm", "prisma", "migrate", "deploy"]

# Sengaja menyalin node_modules dari tahap build (termasuk klien Prisma hasil generate), bukan
# `pnpm install --prod`: klien Prisma hanya valid di node_modules tempat ia di-generate. Ukuran image
# lebih besar dari minimal; dioptimalkan nanti bila perlu.
FROM base AS runtime
ENV NODE_ENV=production \
  PORT=3000 \
  UPLOAD_DIR=/data/uploads
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main"]
