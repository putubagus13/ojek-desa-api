import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { masterDataSchema, seedMasterData } from '../prisma/seed-master-data';
import { seedMasterDataFromFile } from '../prisma/seed-master-data-file';
import { PrismaService } from '../src/prisma/prisma.service';
import { useE2eApp } from './helpers/e2e-app';

const valid = {
  zones: [
    { code: 'a', name: 'Dusun Kaja', neighbors: ['B'] },
    { code: 'B', name: 'Dusun Kelod', neighbors: ['A'] },
    { code: 'C', name: 'Dusun Tengah' },
  ],
  landmarks: [
    { name: 'Balai Desa', lat: -8.4095, lng: 115.1889, zone: 'A' },
    { name: 'Pasar Desa', lat: -8.4121, lng: 115.1932, zone: 'b' },
  ],
};

const parse = (data: unknown): ReturnType<typeof masterDataSchema.parse> =>
  masterDataSchema.parse(data);
const problemsOf = (data: unknown): string[] => {
  const result = masterDataSchema.safeParse(data);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('Seed data master (e2e)', () => {
  let prisma: PrismaService;
  useE2eApp((context) => {
    prisma = context.prisma;
  });

  describe('validasi berkas', () => {
    it('menerima berkas yang benar, menormalkan kode zona ke huruf besar, dan membolehkan komentar _catatan', () => {
      const data = parse({ ...valid, _catatan: 'catatan bebas' });

      expect(data.zones.map((z) => z.code)).toEqual(['A', 'B', 'C']);
      expect(data.landmarks[1]?.zone).toBe('B');
    });

    it('contoh yang disertakan di repo selalu valid', () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const example: unknown = require('../prisma/seed-data/master-data.example.json');

      expect(problemsOf(example)).toEqual([]);
    });

    it.each([
      [
        'kode zona dobel',
        { ...valid, zones: [...valid.zones, { code: 'A', name: 'Lagi' }] },
        /dobel/,
      ],
      [
        'tetangga tidak ada',
        { ...valid, zones: [{ code: 'A', name: 'A', neighbors: ['Z'] }] },
        /tidak ada di daftar zona/,
      ],
      [
        'tetangga diri sendiri',
        { ...valid, zones: [{ code: 'A', name: 'A', neighbors: ['A'] }] },
        /dirinya sendiri/,
      ],
      [
        'nama patokan dobel (tanpa membedakan huruf)',
        {
          ...valid,
          landmarks: [...valid.landmarks, { name: 'balai desa', lat: -8.4, lng: 115.1, zone: 'A' }],
        },
        /dobel/,
      ],
      [
        'zona patokan tidak ada',
        { ...valid, landmarks: [{ name: 'X', lat: -8.4, lng: 115.1, zone: 'Z' }] },
        /tidak ada di daftar zona/,
      ],
      [
        'koordinat (0,0)',
        { ...valid, landmarks: [{ name: 'X', lat: 0, lng: 0, zone: 'A' }] },
        /belum diisi/,
      ],
      [
        'lintang di luar rentang',
        { ...valid, landmarks: [{ name: 'X', lat: 95, lng: 115, zone: 'A' }] },
        /.+/,
      ],
      ['kode zona terlalu panjang', { ...valid, zones: [{ code: 'ABCDE', name: 'A' }] }, /.+/],
    ])('menolak %s', (_label, data, message) => {
      expect(problemsOf(data).join('\n')).toMatch(message);
    });

    it('melaporkan semua masalah sekaligus, bukan satu per satu', () => {
      const data = {
        zones: [{ code: 'A', name: 'A', neighbors: ['Z'] }],
        landmarks: [{ name: 'X', lat: 0, lng: 0, zone: 'Q' }],
      };

      expect(problemsOf(data).length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('memuat ke database', () => {
    it('membuat zona, tetangga dua arah, dan patokan', async () => {
      const summary = await seedMasterData(prisma, parse(valid));

      expect(summary).toEqual({
        zonesCreated: 3,
        zonesUpdated: 0,
        landmarksCreated: 2,
        landmarksUpdated: 0,
      });
      const zones = await prisma.zone.findMany({
        include: { neighbors: true },
        orderBy: { code: 'asc' },
      });
      expect(zones.map((z) => [z.code, z.neighbors.length])).toEqual([
        ['A', 1],
        ['B', 1],
        ['C', 0],
      ]);
      expect(await prisma.landmark.count()).toBe(2);
      expect(await prisma.landmarkDistance.count()).toBe(0);
    });

    it('idempoten: dijalankan lagi tidak menggandakan data, hanya memperbarui', async () => {
      await seedMasterData(prisma, parse(valid));

      const summary = await seedMasterData(prisma, parse(valid));

      expect(summary).toEqual({
        zonesCreated: 0,
        zonesUpdated: 3,
        landmarksCreated: 0,
        landmarksUpdated: 2,
      });
      expect(await prisma.zone.count()).toBe(3);
      expect(await prisma.landmark.count()).toBe(2);
      expect(await prisma.zoneNeighbor.count()).toBe(2);
    });

    it('memperbarui nama, koordinat, dan zona patokan; tidak menghapus yang tidak ada di berkas', async () => {
      await seedMasterData(prisma, parse(valid));
      const changed = {
        ...valid,
        landmarks: [{ name: 'BALAI DESA', lat: -8.5, lng: 115.3, zone: 'C' }],
      };

      await seedMasterData(prisma, parse(changed));

      const balai = await prisma.landmark.findFirstOrThrow({
        where: { name: { equals: 'balai desa', mode: 'insensitive' } },
        include: { zone: true },
      });
      expect(balai).toMatchObject({ lat: -8.5, lng: 115.3, zone: { code: 'C' } });
      expect(await prisma.landmark.count()).toBe(2);
    });

    it('relasi dengan zona di luar berkas tidak disentuh', async () => {
      await seedMasterData(prisma, parse(valid));
      const outsider = await prisma.zone.create({ data: { code: 'Z', name: 'Luar berkas' } });
      const a = await prisma.zone.findUniqueOrThrow({ where: { code: 'A' } });
      await prisma.zoneNeighbor.createMany({
        data: [
          { zoneId: a.id, neighborId: outsider.id },
          { zoneId: outsider.id, neighborId: a.id },
        ],
      });

      await seedMasterData(prisma, parse(valid));

      expect(await prisma.zoneNeighbor.count({ where: { neighborId: outsider.id } })).toBe(1);
    });

    it('relasi tetangga diganti sesuai berkas dan tetap simetris', async () => {
      await seedMasterData(prisma, parse(valid));
      const changed = {
        ...valid,
        zones: [
          { code: 'A', name: 'Dusun Kaja', neighbors: ['C'] },
          { code: 'B', name: 'Dusun Kelod', neighbors: [] },
          { code: 'C', name: 'Dusun Tengah' },
        ],
      };

      await seedMasterData(prisma, parse(changed));

      const rows = await prisma.zoneNeighbor.findMany({ include: { zone: true, neighbor: true } });
      expect(rows.map((r) => `${r.zone.code}>${r.neighbor.code}`).sort()).toEqual(['A>C', 'C>A']);
    });
  });

  describe('dari berkas JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ojek-seed-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const writeFile = (name: string, content: string): string => {
      const path = join(dir, name);
      writeFileSync(path, content);
      return path;
    };

    it('berkas tidak ada → dilewati tanpa error', async () => {
      const result = await seedMasterDataFromFile(prisma, join(dir, 'tidak-ada.json'));

      expect(result.status).toBe('skipped');
      expect(await prisma.zone.count()).toBe(0);
    });

    it('berkas valid → dimuat', async () => {
      const file = writeFile('ok.json', JSON.stringify(valid));

      const result = await seedMasterDataFromFile(prisma, file);

      expect(result).toMatchObject({
        status: 'seeded',
        summary: { zonesCreated: 3, landmarksCreated: 2 },
      });
    });

    it('JSON rusak atau isi salah → invalid dengan daftar masalah, dan database tidak berubah', async () => {
      const broken = await seedMasterDataFromFile(prisma, writeFile('rusak.json', '{ bukan json'));
      const wrong = await seedMasterDataFromFile(
        prisma,
        writeFile(
          'salah.json',
          JSON.stringify({ zones: [{ code: 'A', name: 'A', neighbors: ['Z'] }], landmarks: [] }),
        ),
      );

      expect(broken).toMatchObject({
        status: 'invalid',
        problems: ['berkas bukan JSON yang valid'],
      });
      expect(wrong.status).toBe('invalid');
      expect(await prisma.zone.count()).toBe(0);
    });
  });
});
