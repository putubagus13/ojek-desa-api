import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import {
  OrderBody,
  OrderFixture,
  orderBody as body,
  postOrder,
  setupOrderFixture,
} from './helpers/order-fixtures';

describe('Buat order: rute, layanan, dan jadwal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const post = (auth: string, payload: object): request.Test => postOrder(app, auth, payload);
  const setup = (meters = 5_000): Promise<OrderFixture> => setupOrderFixture(app, prisma, meters);

  describe('titik bebas dan jarak', () => {
    it('titik bebas butuh jarak manual dan zona jemput', async () => {
      const { auth, b, zoneId } = await setup();

      const res = await post(auth, {
        service: 'OJEK',
        customer: { phone: '081234567890' },
        pickup: { text: 'Warung Bu Ani', zoneId },
        drop: { landmarkId: b },
        distanceMeters: 8_000,
      }).expect(201);

      expect((res.body as OrderBody).data).toMatchObject({
        fare: 22_500,
        distanceMeters: 8_000,
        pickup: { landmarkId: null, text: 'Warung Bu Ani', zoneId, lat: null, lng: null },
      });
    });

    it.each([
      [
        'titik bebas tanpa jarak',
        (_a: string, b: string, z: string) => ({
          pickup: { text: 'X', zoneId: z },
          drop: { landmarkId: b },
        }),
      ],
      [
        'dua patokan tetapi jarak diisi manual',
        (a: string, b: string) => ({
          pickup: { landmarkId: a },
          drop: { landmarkId: b },
          distanceMeters: 1_000,
        }),
      ],
      [
        'tujuan bebas tanpa jarak',
        (a: string) => ({ pickup: { landmarkId: a }, drop: { text: 'Rumah Pak Budi' } }),
      ],
      [
        'jemput titik bebas tanpa zona',
        (_a: string, b: string) => ({
          pickup: { text: 'X' },
          drop: { landmarkId: b },
          distanceMeters: 1_000,
        }),
      ],
      [
        'jemput campuran patokan dan teks',
        (a: string, b: string, z: string) => ({
          pickup: { landmarkId: a, text: 'X', zoneId: z },
          drop: { landmarkId: b },
        }),
      ],
    ])('menolak %s → 400 VALIDATION_ERROR', async (_label, build) => {
      const { auth, a, b, zoneId } = await setup();

      const res = await post(auth, {
        service: 'OJEK',
        customer: { phone: '081234567890' },
        ...build(a, b, zoneId),
      }).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });

    it('zona jemput tidak ada → 400 ORDER_ZONE_INVALID; patokan tidak ada → 404', async () => {
      const { auth, a } = await setup();

      const zone = await post(
        auth,
        body(a, a, {
          pickup: { text: 'X', zoneId: 'tidak-ada' },
          drop: { text: 'Y' },
          distanceMeters: 1_000,
        }),
      ).expect(400);
      const landmark = await post(auth, body('tidak-ada', a)).expect(404);

      expect((zone.body as ErrorBody).error.code).toBe('ORDER_ZONE_INVALID');
      expect((landmark.body as ErrorBody).error.code).toBe('LANDMARK_NOT_FOUND');
    });

    it('pasangan patokan tanpa data jarak → 409 DISTANCE_NOT_AVAILABLE', async () => {
      const { auth, a, b } = await setup();
      await prisma.landmarkDistance.deleteMany();

      const res = await post(auth, body(a, b)).expect(409);

      expect((res.body as ErrorBody).error.code).toBe('DISTANCE_NOT_AVAILABLE');
      expect(await prisma.order.count()).toBe(0);
    });

    it('jemput dan tujuan di patokan yang sama berjarak 0, tarif km pertama', async () => {
      const { auth, a } = await setup();

      const res = await post(auth, body(a, a)).expect(201);

      expect((res.body as ErrorBody & OrderBody).data).toMatchObject({
        distanceMeters: 0,
        fare: 10_000,
      });
    });
  });

  describe('layanan dan wajib transfer (FR-ORD-05)', () => {
    it.each(['MAKAN', 'SEKOLAH', 'TAKSI'])(
      'layanan %s belum bisa dipesan → 400',
      async (service) => {
        const { auth, a, b } = await setup();

        await post(auth, body(a, b, { service })).expect(400);
      },
    );

    it('estPurchase hanya untuk TITIP', async () => {
      const { auth, a, b } = await setup();

      await post(auth, body(a, b, { service: 'OJEK', estPurchase: 50_000 })).expect(400);
      await post(auth, body(a, b, { service: 'TITIP', estPurchase: 50_000 })).expect(201);
    });

    it('TITIP di atas batas talangan terkunci; tepat di batas tidak', async () => {
      const { auth, a, b } = await setup();

      const over = await post(auth, body(a, b, { service: 'TITIP', estPurchase: 100_001 })).expect(
        201,
      );
      const at = await post(auth, body(a, b, { service: 'TITIP', estPurchase: 100_000 })).expect(
        201,
      );

      expect((over.body as OrderBody).data).toMatchObject({ prepayRequired: true, locked: true });
      expect((at.body as OrderBody).data).toMatchObject({ prepayRequired: false, locked: false });
    });

    it('customer mustPrepay: TITIP terkunci berapa pun belanjanya, OJEK tidak', async () => {
      const { auth, a, b } = await setup();
      await prisma.customer.create({ data: { phone: '6281234567890', mustPrepay: true } });

      const titip = await post(auth, body(a, b, { service: 'TITIP', estPurchase: 10_000 })).expect(
        201,
      );
      const ojek = await post(auth, body(a, b, { service: 'OJEK' })).expect(201);

      expect((titip.body as OrderBody).data.locked).toBe(true);
      expect((ojek.body as OrderBody).data.locked).toBe(false);
    });
  });

  describe('order terjadwal', () => {
    it('waktu di masa depan disimpan', async () => {
      const { auth, a, b } = await setup();
      const at = new Date(Date.now() + 3 * 3_600_000).toISOString();

      const res = await post(auth, body(a, b, { scheduledAt: at })).expect(201);

      expect((res.body as OrderBody).data.scheduledAt).toBe(at);
    });

    it.each([
      ['sudah lewat', () => new Date(Date.now() - 60_000).toISOString()],
      ['lebih dari 30 hari', () => new Date(Date.now() + 31 * 86_400_000).toISOString()],
    ])('waktu %s → 400 SCHEDULE_INVALID', async (_label, make) => {
      const { auth, a, b } = await setup();

      const res = await post(auth, body(a, b, { scheduledAt: make() })).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('SCHEDULE_INVALID');
    });

    it('format waktu salah → 400 VALIDATION_ERROR', async () => {
      const { auth, a, b } = await setup();

      await post(auth, body(a, b, { scheduledAt: 'besok pagi' })).expect(400);
    });
  });
});
