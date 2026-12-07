import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { setSettings } from './helpers/dispatch-fixtures';
import { createDriver, createUserAndLogin, setOrderStatus } from './helpers/factories';
import { createOrderViaApi, setupOrderFixture } from './helpers/order-fixtures';

interface Daily {
  date: string;
  totals: {
    orders: number;
    completed: number;
    cancelled: number;
    inProgress: number;
    completedFare: number;
  };
  byStatus: Record<string, number>;
  byService: Record<string, number>;
  byHour: { hour: number; orders: number }[];
  byZone: { zoneId: string; orders: number }[];
}
interface DriverRow {
  driverId: string;
  orders: number;
  completed: number;
  cancelledByDriver: number;
  ratingAverage: number | null;
  ratingCount: number;
  interests: number;
  avgResponseSec: number | null;
}
interface ShiftRow {
  user: { id: string };
  ordersCreated: number;
  confirmedOrders: number;
  avgConfirmSec: number | null;
  slowConfirmations: number;
}

describe('Laporan (FR-RPT-01..03) (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const get = (auth: string, path: string): request.Test =>
    request(httpServer(app)).get(`/api/v1/reports/${path}`).set('Authorization', auth);
  const dataOf = <T>(res: request.Response): T => (res.body as { data: T }).data;
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const confirm = (auth: string, id: string): request.Test =>
    request(httpServer(app)).post(`/api/v1/orders/${id}/confirm`).set('Authorization', auth);

  /** Memundurkan awal shift supaya order yang dibuat mundur (waktu konfirmasi lama) tetap milik shift. */
  const startShiftEarlier = (adminId: string): Promise<unknown> =>
    prisma.adminShift.updateMany({
      where: { userId: adminId, endedAt: null },
      data: { startedAt: new Date(Date.now() - 2 * 60 * 60_000) },
    });

  describe('GET /reports/daily', () => {
    it('menghitung order hari ini per status, layanan, jam, dan zona; tarif hanya dari order selesai', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const done = await createOrderViaApi(app, fx);
      const cancelled = await createOrderViaApi(app, fx, { service: 'ANTAR' });
      await createOrderViaApi(app, fx);
      await setOrderStatus(prisma, done.id, 'COMPLETED');
      await setOrderStatus(prisma, cancelled.id, 'CANCELLED');

      const res = await get(fx.auth, 'daily').expect(200);

      const report = dataOf<Daily>(res);
      expect(report.totals).toEqual({
        orders: 3,
        completed: 1,
        cancelled: 1,
        inProgress: 1,
        completedFare: done.fare,
      });
      expect(report.byStatus).toMatchObject({ COMPLETED: 1, CANCELLED: 1, NEW: 1 });
      expect(report.byService).toMatchObject({ ANTAR: 1 });
      expect(report.byHour).toHaveLength(24);
      expect(report.byHour.reduce((sum, h) => sum + h.orders, 0)).toBe(3);
      expect(report.byZone).toEqual([expect.objectContaining({ zoneId: fx.zoneId, orders: 3 })]);
    });

    it('hanya order pada tanggal yang diminta; tanggal kosong tetap lengkap berisi nol', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const old = await createOrderViaApi(app, fx);
      await createOrderViaApi(app, fx);
      await prisma.order.update({ where: { id: old.id }, data: { dateKey: '250101' } });

      const today = dataOf<Daily>(await get(fx.auth, 'daily').expect(200));
      const past = dataOf<Daily>(await get(fx.auth, 'daily?date=2025-01-01').expect(200));
      const empty = dataOf<Daily>(await get(fx.auth, 'daily?date=2024-02-29').expect(200));

      expect(today.totals.orders).toBe(1);
      expect(past.totals.orders).toBe(1);
      expect(empty.totals.orders).toBe(0);
      expect(Object.keys(empty.byStatus)).toHaveLength(8);
      expect(empty.byHour).toHaveLength(24);
    });

    it.each(['2026-02-30', '2026-13-01', '07-12-2026', 'kemarin', ''])(
      'tanggal %j tidak valid → 400',
      async (date) => {
        const fx = await setupOrderFixture(app, prisma);

        await get(fx.auth, `daily?date=${date}`).expect(400);
      },
    );
  });

  describe('GET /reports/drivers', () => {
    it('menghitung order selesai, pembatalan driver, rating, dan kecepatan AMBIL per driver', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const alice = await createDriver(prisma, { name: 'Alice', accountStatus: 'ACTIVE' });
      const budi = await createDriver(prisma, { name: 'Budi', accountStatus: 'ACTIVE' });
      const idle = await createDriver(prisma, { name: 'Tanpa Aktivitas', accountStatus: 'ACTIVE' });
      const first = await createOrderViaApi(app, fx);
      const second = await createOrderViaApi(app, fx);
      const third = await createOrderViaApi(app, fx);
      await prisma.order.updateMany({
        where: { id: { in: [first.id, second.id] } },
        data: { status: 'COMPLETED', driverId: alice.id },
      });
      await prisma.order.update({ where: { id: first.id }, data: { rating: 5 } });
      await prisma.order.update({ where: { id: second.id }, data: { rating: 4 } });
      await prisma.order.update({
        where: { id: third.id },
        data: { status: 'COMPLETED', driverId: budi.id },
      });
      await prisma.orderEvent.create({
        data: {
          orderId: third.id,
          fromStatus: 'ASSIGNED',
          toStatus: 'WAITING_DRIVER',
          actorType: 'DRIVER',
          actorId: budi.id,
          note: 'Dibatalkan driver (uji)',
        },
      });
      const opens = new Date(Date.now() - 60_000);
      const round = await prisma.dispatchRound.create({
        data: { orderId: first.id, mode: 'AUTO', status: 'CLOSED', opensAt: opens },
      });
      await prisma.dispatchInterest.create({
        data: {
          roundId: round.id,
          driverId: alice.id,
          zoneIdAtTap: fx.zoneId,
          tappedAt: new Date(opens.getTime() + 12_000),
        },
      });

      const res = await get(fx.auth, 'drivers').expect(200);

      const rows = dataOf<{ drivers: DriverRow[] }>(res).drivers;
      expect(rows.map((r) => r.driverId)).toEqual([alice.id, budi.id]);
      expect(rows[0]).toMatchObject({
        orders: 2,
        completed: 2,
        cancelledByDriver: 0,
        ratingAverage: 4.5,
        ratingCount: 2,
        interests: 1,
        avgResponseSec: 12,
      });
      expect(rows[1]).toMatchObject({
        completed: 1,
        cancelledByDriver: 1,
        ratingAverage: null,
        interests: 0,
        avgResponseSec: null,
      });
      expect(rows.some((r) => r.driverId === idle.id)).toBe(false);
    });

    it('order di luar rentang tanggal tidak dihitung', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const driver = await createDriver(prisma, { accountStatus: 'ACTIVE' });
      const order = await createOrderViaApi(app, fx);
      await prisma.order.update({
        where: { id: order.id },
        data: { status: 'COMPLETED', driverId: driver.id, dateKey: '250101' },
      });

      const recent = await get(fx.auth, 'drivers').expect(200);
      const past = await get(fx.auth, 'drivers?from=2025-01-01&to=2025-01-01').expect(200);

      expect(dataOf<{ drivers: DriverRow[] }>(recent).drivers).toHaveLength(0);
      expect(dataOf<{ drivers: DriverRow[] }>(past).drivers).toHaveLength(1);
    });
    it('AMBIL dan pembatalan driver di luar rentang tanggal tidak dihitung', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const driver = await createDriver(prisma, { accountStatus: 'ACTIVE' });
      const order = await createOrderViaApi(app, fx);
      const long = new Date(Date.now() - 30 * 24 * 60 * 60_000);
      const round = await prisma.dispatchRound.create({
        data: { orderId: order.id, mode: 'AUTO', status: 'CLOSED', opensAt: long },
      });
      await prisma.dispatchInterest.create({
        data: { roundId: round.id, driverId: driver.id, zoneIdAtTap: fx.zoneId, tappedAt: long },
      });
      await prisma.orderEvent.create({
        data: {
          orderId: order.id,
          toStatus: 'WAITING_DRIVER',
          actorType: 'DRIVER',
          actorId: driver.id,
          createdAt: long,
        },
      });

      const res = await get(fx.auth, 'drivers').expect(200);

      expect(dataOf<{ drivers: DriverRow[] }>(res).drivers).toHaveLength(0);
    });
  });

  describe('GET /reports/shifts', () => {
    it('menghitung order dibuat, rata-rata waktu konfirmasi, dan konfirmasi lambat; transfer tidak dihitung', async () => {
      const fx = await setupOrderFixture(app, prisma);
      await startShiftEarlier(fx.adminId);
      const quick = await createOrderViaApi(app, fx);
      const slow = await createOrderViaApi(app, fx);
      const locked = await createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });
      await createOrderViaApi(app, fx);
      await confirm(fx.auth, quick.id).expect(200);
      await prisma.order.update({
        where: { id: slow.id },
        data: { createdAt: new Date(Date.now() - 10 * 60_000) },
      });
      await confirm(fx.auth, slow.id).expect(200);
      await request(httpServer(app))
        .post(`/api/v1/orders/${locked.id}/mark-prepaid`)
        .set('Authorization', fx.auth)
        .expect(200);
      await prisma.order.update({
        where: { id: locked.id },
        data: { createdAt: new Date(Date.now() - 30 * 60_000) },
      });
      await confirm(fx.auth, locked.id).expect(200);

      const res = await get(fx.auth, 'shifts').expect(200);

      const body = dataOf<{ slowConfirmMin: number; shifts: ShiftRow[] }>(res);
      expect(body.slowConfirmMin).toBe(5);
      expect(body.shifts).toHaveLength(1);
      expect(body.shifts[0]).toMatchObject({
        user: { id: fx.adminId },
        ordersCreated: 4,
        confirmedOrders: 2,
        slowConfirmations: 1,
      });
      expect(body.shifts[0]?.avgConfirmSec).toBeGreaterThanOrEqual(300);
    });

    it('batas konfirmasi lambat mengikuti pengaturan report.slowConfirmMin', async () => {
      const fx = await setupOrderFixture(app, prisma);
      await startShiftEarlier(fx.adminId);
      const order = await createOrderViaApi(app, fx);
      await prisma.order.update({
        where: { id: order.id },
        data: { createdAt: new Date(Date.now() - 3 * 60_000) },
      });
      await confirm(fx.auth, order.id).expect(200);
      const before = dataOf<{ shifts: ShiftRow[] }>(await get(fx.auth, 'shifts').expect(200));
      await setSettings(app, prisma, { 'report.slowConfirmMin': 2 });

      const after = dataOf<{ shifts: ShiftRow[] }>(await get(fx.auth, 'shifts').expect(200));

      expect(before.shifts[0]?.slowConfirmations).toBe(0);
      expect(after.shifts[0]?.slowConfirmations).toBe(1);
    });

    it('shift di luar rentang tanggal tidak muncul', async () => {
      const fx = await setupOrderFixture(app, prisma);

      const res = await get(fx.auth, 'shifts?from=2025-01-01&to=2025-01-02').expect(200);

      expect(dataOf<{ shifts: ShiftRow[] }>(res).shifts).toHaveLength(0);
    });
  });

  describe('rentang tanggal dan akses', () => {
    it.each([
      ['drivers?from=2026-12-08&to=2026-12-07', 'terbalik'],
      ['shifts?from=2026-01-01&to=2026-12-31', 'lebih dari 93 hari'],
      ['drivers?from=2026-02-30', 'tanggal tidak nyata'],
    ])('%s (%s) → 400', async (path) => {
      const fx = await setupOrderFixture(app, prisma);

      const res = await get(fx.auth, path).expect(400);

      expect(['REPORT_RANGE_INVALID', 'VALIDATION_ERROR']).toContain(codeOf(res));
    });

    it('rentang 93 hari diterima', async () => {
      const fx = await setupOrderFixture(app, prisma);

      await get(fx.auth, 'drivers?from=2026-09-06&to=2026-12-07').expect(200);
    });

    it.each(['daily', 'drivers', 'shifts'])(
      '%s: OWNER dan ADMIN boleh, COORDINATOR 403, tanpa login 401',
      async (path) => {
        const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
        const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
        const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

        await get(owner.auth, path).expect(200);
        await get(admin.auth, path).expect(200);
        await get(coordinator.auth, path).expect(403);
        await request(httpServer(app)).get(`/api/v1/reports/${path}`).expect(401);
      },
    );
  });
});
