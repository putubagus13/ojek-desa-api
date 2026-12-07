import { INestApplication } from '@nestjs/common';
import { Driver } from '@prisma/client';
import request from 'supertest';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { manualCall, openRoundFor, readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { callbackUpdate, sendUpdate } from './helpers/telegram-updates';

const GROUP_ID = -1009999999999;
const REASON = 'Driver zona A sedang penuh, dipilih manual';

interface DriversReport {
  drivers: {
    driverId: string;
    completed: number;
    ratingAverage: number | null;
    interests: number;
  }[];
}
interface Daily {
  totals: { orders: number; completed: number; completedFare: number };
}

/** Alur utama PRD 18.1: login → shift → order → dispatch → status → selesai → rating → laporan. */
describe('Alur utama end-to-end (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const get = (auth: string, path: string): request.Test =>
    request(httpServer(app)).get(`/api/v1/${path}`).set('Authorization', auth);
  const post = (auth: string, path: string, body: object = {}): request.Test =>
    request(httpServer(app)).post(`/api/v1/${path}`).set('Authorization', auth).send(body);
  const dataOf = <T>(res: request.Response): T => (res.body as { data: T }).data;
  const press = (data: string, driver: Driver, group = false): Promise<void> =>
    sendUpdate(
      app,
      callbackUpdate(
        data,
        Number(driver.telegramUserId),
        group ? { chatId: GROUP_ID, chatType: 'supergroup' } : undefined,
      ),
    );
  const driveToCompleted = async (orderId: string, driver: Driver): Promise<void> => {
    for (const step of ['otw', 'pick', 'done']) await press(`st:${orderId}:${step}`, driver);
  };

  it('otomatis: AMBIL di grup → ronde ditutup → OTW/JEMPUT/SELESAI → rating → tampil di laporan', async () => {
    const { fix, roundId } = await openRoundFor(app, prisma);
    const { auth, orderId } = { auth: fix.fx.auth, orderId: fix.orderId };
    const winner = await readyDriver(prisma, fix.zones.A, { name: 'Made', waitingMinutes: 20 });
    await readyDriver(prisma, fix.zones.A, { name: 'Wayan', waitingMinutes: 1 });

    await press(`amb:${roundId}`, winner, true);
    await app.get(DispatchCloseService).close(roundId, 'CLOSE');

    expect(
      dataOf<{ status: string }>(await get(auth, `orders/${orderId}`).expect(200)),
    ).toMatchObject({
      status: 'ASSIGNED',
    });
    expect(await prisma.driver.findUniqueOrThrow({ where: { id: winner.id } })).toMatchObject({
      workStatus: 'BUSY',
    });

    await driveToCompleted(orderId, winner);

    const completed = dataOf<{ status: string; rating: number | null }>(
      await get(auth, `orders/${orderId}`).expect(200),
    );
    expect(completed).toMatchObject({ status: 'COMPLETED', rating: null });
    await post(auth, `orders/${orderId}/rating`, { rating: 5 }).expect(200);
    expect(await prisma.driver.findUniqueOrThrow({ where: { id: winner.id } })).toMatchObject({
      workStatus: 'READY',
      zoneId: fix.zones.A,
    });

    const daily = dataOf<Daily>(await get(auth, 'reports/daily').expect(200));
    const drivers = dataOf<DriversReport>(await get(auth, 'reports/drivers').expect(200));
    expect(daily.totals).toMatchObject({ orders: 1, completed: 1 });
    expect(daily.totals.completedFare).toBeGreaterThan(0);
    expect(drivers.drivers).toEqual([
      expect.objectContaining({
        driverId: winner.id,
        completed: 1,
        ratingAverage: 5,
        interests: 1,
      }),
    ]);

    await post(auth, 'shifts/end', { handoverNote: 'Semua order selesai' }).expect(200);
  });

  it('manual: tanpa Kunci ditolak; dengan Kunci + alasan driver ditetapkan, selesai, dan tercatat di audit', async () => {
    const { fix, admin } = await setupManual(app, prisma);
    const driver = await readyDriver(prisma, fix.zones.A, { name: 'Ketut' });

    const refused = await manualCall(app, { auth: admin.auth }, fix.orderId, 'assign', {
      driverId: driver.id,
      reason: REASON,
    }).expect(403);
    expect((refused.body as ErrorBody).error.code).toBe('ELEVATION_REQUIRED');
    expect(await prisma.order.findUniqueOrThrow({ where: { id: fix.orderId } })).toMatchObject({
      status: 'CONFIRMED',
      driverId: null,
    });

    await manualCall(app, admin, fix.orderId, 'assign', {
      driverId: driver.id,
      reason: REASON,
    }).expect(200);
    await driveToCompleted(fix.orderId, driver);
    await post(admin.auth, `orders/${fix.orderId}/rating`, { rating: 4 }).expect(200);

    expect(await prisma.order.findUniqueOrThrow({ where: { id: fix.orderId } })).toMatchObject({
      status: 'COMPLETED',
      driverId: driver.id,
      rating: 4,
    });
    const audit = await prisma.auditLog.findMany({ where: { action: 'order.assign_manual' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entityId: fix.orderId, reason: REASON });
    const report = dataOf<DriversReport>(await get(admin.auth, 'reports/drivers').expect(200));
    expect(report.drivers[0]).toMatchObject({
      driverId: driver.id,
      completed: 1,
      ratingAverage: 4,
    });
  });
});
