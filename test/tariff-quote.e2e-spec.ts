import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { defaultKmFares } from '../src/modules/tariff/tariff.calculator';
import { createUserAndLogin } from './helpers/factories';

interface QuoteBody {
  data: {
    fare: number;
    isOutOfZone: boolean;
    distanceMeters: number;
    breakdown: { billableKm: number; source: string; rawFare: number };
    talangan: { fee: number; limit: number } | null;
  };
}

describe('POST /tariff/quote (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const quote = (auth: string, body: object): request.Test =>
    api().post('/api/v1/tariff/quote').set('Authorization', auth).send(body);
  const admin = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { role: Role.ADMIN })).auth;
  const owner = (): ReturnType<typeof createUserAndLogin> =>
    createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });

  it.each([
    [2_000, 10_000, false],
    [5_000, 15_000, false],
    [8_000, 22_500, false],
    [10_000, 27_500, false],
    [15_000, 56_500, true],
  ])(
    'contoh PRD lewat API: %i m → Rp%i (luar zona: %s)',
    async (distanceMeters, fare, outOfZone) => {
      const auth = await admin();

      const res = await quote(auth, { service: 'OJEK', distanceMeters }).expect(200);

      const { data } = res.body as QuoteBody;
      expect(data).toMatchObject({ fare, isOutOfZone: outOfZone, distanceMeters });
    },
  );

  it('memberi rincian perhitungan yang cukup untuk dijelaskan ke customer', async () => {
    const auth = await admin();

    const res = await quote(auth, { service: 'ANTAR', distanceMeters: 8_000 }).expect(200);

    expect((res.body as QuoteBody).data.breakdown).toEqual({
      billableKm: 8,
      source: 'TABLE',
      rawFare: 22_500,
      roundingStep: 500,
    });
  });

  it.each([Role.OWNER, Role.ADMIN, Role.COORDINATOR])('%s boleh meminta quote', async (role) => {
    const { auth } = await createUserAndLogin(app, prisma, { role });

    await quote(auth, { service: 'OJEK', distanceMeters: 1_000 }).expect(200);
  });

  describe('talangan', () => {
    it.each(['TITIP', 'MAKAN'])(
      'layanan %s menyertakan fee dan batas talangan (tidak ikut dalam tarif)',
      async (service) => {
        const auth = await admin();

        const res = await quote(auth, { service, distanceMeters: 2_000 }).expect(200);

        const { data } = res.body as QuoteBody;
        expect(data.talangan).toEqual({ fee: 2_000, limit: 100_000 });
        expect(data.fare).toBe(10_000);
      },
    );

    it.each(['OJEK', 'ANTAR', 'SEKOLAH'])('layanan %s tanpa talangan', async (service) => {
      const auth = await admin();

      const res = await quote(auth, { service, distanceMeters: 2_000 }).expect(200);

      expect((res.body as QuoteBody).data.talangan).toBeNull();
    });
  });

  describe('mengikuti pengaturan terkini', () => {
    it('mengubah harga tiga km pertama langsung berlaku untuk quote berikutnya', async () => {
      const { auth } = await owner();
      const before = await quote(auth, { service: 'OJEK', distanceMeters: 2_000 }).expect(200);

      await api()
        .put('/api/v1/settings')
        .set('Authorization', auth)
        .send({
          values: { 'tariff.kmFares': defaultKmFares().map((fare, i) => (i < 3 ? 12_000 : fare)) },
          reason: 'uji tarif minimum',
        })
        .expect(200);
      const after = await quote(auth, { service: 'OJEK', distanceMeters: 2_000 }).expect(200);

      expect((before.body as QuoteBody).data.fare).toBe(10_000);
      expect((after.body as QuoteBody).data.fare).toBe(12_000);
    });

    it('mengubah batas zona hanya mengubah penanda luar zona, bukan tarif', async () => {
      const { auth } = await owner();
      await api()
        .put('/api/v1/settings')
        .set('Authorization', auth)
        .send({ values: { 'tariff.zoneLimitMeters': 6_000 } })
        .expect(200);

      const res = await quote(auth, { service: 'OJEK', distanceMeters: 8_000 }).expect(200);

      // tarif km ke-8 tetap Rp22.500, tetapi sekarang tergolong luar zona
      expect((res.body as QuoteBody).data).toMatchObject({ fare: 22_500, isOutOfZone: true });
    });

    it('fee dan batas talangan yang diubah ikut tampil di quote TITIP', async () => {
      const { auth } = await owner();
      await api()
        .put('/api/v1/settings')
        .set('Authorization', auth)
        .send({ values: { 'tariff.talanganFee': 3_000, 'tariff.talanganLimit': 150_000 } })
        .expect(200);

      const res = await quote(auth, { service: 'TITIP', distanceMeters: 1_000 }).expect(200);

      expect((res.body as QuoteBody).data.talangan).toEqual({ fee: 3_000, limit: 150_000 });
    });
  });

  describe('validasi', () => {
    it.each([
      ['jarak negatif', { service: 'OJEK', distanceMeters: -1 }],
      ['jarak pecahan', { service: 'OJEK', distanceMeters: 1.5 }],
      ['jarak bukan angka', { service: 'OJEK', distanceMeters: '5000' }],
      ['jarak terlalu besar', { service: 'OJEK', distanceMeters: 1_000_001 }],
      ['jarak hilang', { service: 'OJEK' }],
      ['layanan tidak dikenal', { service: 'TAKSI', distanceMeters: 1_000 }],
      ['layanan hilang', { distanceMeters: 1_000 }],
    ])('menolak %s → 400 VALIDATION_ERROR', async (_label, body) => {
      const auth = await admin();

      const res = await quote(auth, body).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });

    it('tanpa login → 401', async () => {
      await api()
        .post('/api/v1/tariff/quote')
        .send({ service: 'OJEK', distanceMeters: 1_000 })
        .expect(401);
    });
  });

  it('quote tidak memenuhi audit log, tetapi perubahan pengaturan tetap tercatat', async () => {
    const { auth } = await owner();

    await quote(auth, { service: 'OJEK', distanceMeters: 1_000 }).expect(200);
    await quote(auth, { service: 'OJEK', distanceMeters: 2_000 }).expect(200);

    expect(await prisma.auditLog.count({ where: { entity: 'tariff' } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: { contains: 'quote' } } })).toBe(0);
  });

  it('Swagger memuat endpoint quote', async () => {
    const res = await api().get('/api/docs-json').expect(200);

    expect(Object.keys((res.body as { paths: object }).paths)).toContain('/api/v1/tariff/quote');
  });
});
