import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { personNameSchema } from '../src/common/dto/fields';
import { isNullIsland, roundCoordinate } from '../src/modules/landmarks/landmarks.rules';
import { buildNeighborRows } from '../src/modules/zones/zones.rules';

const ZONE_CODE = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(4)
  .regex(/^[A-Z0-9]+$/, 'hanya boleh huruf dan angka');

const zoneSchema = z.object({
  code: ZONE_CODE,
  name: personNameSchema,
  neighbors: z.array(ZONE_CODE).default([]),
});

const landmarkSchema = z.object({
  name: personNameSchema,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  zone: ZONE_CODE,
});

type RawMasterData = {
  zones: z.infer<typeof zoneSchema>[];
  landmarks: z.infer<typeof landmarkSchema>[];
};
type Issues = z.RefinementCtx;

const problem = (ctx: Issues, path: (string | number)[], message: string): void => {
  ctx.addIssue({ code: 'custom', path, message });
};

function checkZones(data: RawMasterData, ctx: Issues): Set<string> {
  const codes = new Set<string>();
  data.zones.forEach((zone, i) => {
    if (codes.has(zone.code)) problem(ctx, ['zones', i, 'code'], `kode zona ${zone.code} dobel`);
    codes.add(zone.code);
  });
  data.zones.forEach((zone, i) =>
    zone.neighbors.forEach((neighbor, j) => {
      const path = ['zones', i, 'neighbors', j];
      if (neighbor === zone.code)
        problem(ctx, path, 'zona tidak bisa bertetangga dengan dirinya sendiri');
      else if (!codes.has(neighbor))
        problem(ctx, path, `zona tetangga ${neighbor} tidak ada di daftar zona`);
    }),
  );
  return codes;
}

function checkLandmarks(data: RawMasterData, zoneCodes: Set<string>, ctx: Issues): void {
  const names = new Set<string>();
  data.landmarks.forEach((landmark, i) => {
    const key = landmark.name.toLowerCase();
    if (names.has(key))
      problem(ctx, ['landmarks', i, 'name'], `nama patokan "${landmark.name}" dobel`);
    names.add(key);
    if (!zoneCodes.has(landmark.zone))
      problem(ctx, ['landmarks', i, 'zone'], `zona ${landmark.zone} tidak ada di daftar zona`);
    if (isNullIsland(landmark.lat, landmark.lng))
      problem(ctx, ['landmarks', i, 'lat'], 'koordinat (0, 0) belum diisi');
  });
}

/**
 * Format berkas data master (lihat `seed-data/master-data.example.json`). Pemeriksaan silang
 * ada di `superRefine` supaya semua kesalahan dilaporkan sekaligus, bukan satu per satu.
 */
export const masterDataSchema = z
  .object({
    _catatan: z.string().optional(),
    zones: z.array(zoneSchema),
    landmarks: z.array(landmarkSchema),
  })
  .superRefine((data, ctx) => checkLandmarks(data, checkZones(data, ctx), ctx));

export type MasterData = z.infer<typeof masterDataSchema>;

export interface MasterDataSummary {
  zonesCreated: number;
  zonesUpdated: number;
  landmarksCreated: number;
  landmarksUpdated: number;
}

async function upsertZones(
  tx: Prisma.TransactionClient,
  data: MasterData,
  summary: MasterDataSummary,
): Promise<Map<string, string>> {
  const idByCode = new Map<string, string>();
  for (const zone of data.zones) {
    const existing = await tx.zone.findUnique({ where: { code: zone.code } });
    const saved = existing
      ? await tx.zone.update({ where: { id: existing.id }, data: { name: zone.name } })
      : await tx.zone.create({ data: { code: zone.code, name: zone.name } });
    summary[existing ? 'zonesUpdated' : 'zonesCreated'] += 1;
    idByCode.set(zone.code, saved.id);
  }
  return idByCode;
}

/**
 * Mengganti relasi tetangga antar zona yang ada di berkas. Relasi dua arah, jadi graf hasilnya
 * adalah gabungan semua deklarasi: bila A menyebut C sebagai tetangga, C otomatis bertetangga
 * dengan A walau daftar C kosong. Relasi dengan zona di luar berkas tidak disentuh.
 */
async function replaceNeighbors(
  tx: Prisma.TransactionClient,
  data: MasterData,
  idByCode: Map<string, string>,
): Promise<void> {
  const idOf = (code: string): string => idByCode.get(code) ?? '';
  const fileZoneIds = data.zones.map((zone) => idOf(zone.code));

  await tx.zoneNeighbor.deleteMany({
    where: { zoneId: { in: fileZoneIds }, neighborId: { in: fileZoneIds } },
  });
  const rows = data.zones.flatMap((zone) =>
    buildNeighborRows(idOf(zone.code), zone.neighbors.map(idOf)),
  );
  await tx.zoneNeighbor.createMany({ data: rows, skipDuplicates: true });
}

async function upsertLandmarks(
  tx: Prisma.TransactionClient,
  data: MasterData,
  idByCode: Map<string, string>,
  summary: MasterDataSummary,
): Promise<void> {
  for (const landmark of data.landmarks) {
    const values = {
      name: landmark.name,
      lat: roundCoordinate(landmark.lat),
      lng: roundCoordinate(landmark.lng),
      zoneId: idByCode.get(landmark.zone) ?? '',
    };
    const existing = await tx.landmark.findFirst({
      where: { name: { equals: landmark.name, mode: 'insensitive' } },
    });
    if (existing) await tx.landmark.update({ where: { id: existing.id }, data: values });
    else await tx.landmark.create({ data: values });
    summary[existing ? 'landmarksUpdated' : 'landmarksCreated'] += 1;
  }
}

/**
 * Memuat zona, tetangga, dan patokan. Aman dijalankan berulang: dicocokkan lewat kode zona dan
 * nama patokan; yang sudah ada diperbarui, yang tidak ada di berkas TIDAK dihapus. Jarak tidak
 * diisi di sini; hitung lewat `POST /landmarks/distances/recompute`.
 */
export async function seedMasterData(
  prisma: PrismaClient,
  data: MasterData,
): Promise<MasterDataSummary> {
  const summary: MasterDataSummary = {
    zonesCreated: 0,
    zonesUpdated: 0,
    landmarksCreated: 0,
    landmarksUpdated: 0,
  };
  await prisma.$transaction(async (tx) => {
    const idByCode = await upsertZones(tx, data, summary);
    await replaceNeighbors(tx, data, idByCode);
    await upsertLandmarks(tx, data, idByCode, summary);
  });
  return summary;
}
