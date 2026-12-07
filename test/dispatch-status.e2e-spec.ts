import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { createOrderViaApi } from './helpers/order-fixtures';
import { ManualFixture, manualCall, readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';
import { callbackUpdate, sendUpdate } from './helpers/telegram-updates';

describe('Dispatch manual: status atas nama driver (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  let baseUrl: string;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeAll(async () => {
    baseUrl = await listenOnRandomPort(app);
  });
  beforeEach(() => fake.reset());

  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const order = (id: string): ReturnType<typeof prisma.order.findUniqueOrThrow> =>
    prisma.order.findUniqueOrThrow({ where: { id } });
  const driverRow = (id: string): Promise<Driver> =>
    prisma.driver.findUniqueOrThrow({ where: { id } });
  const events = (
    orderId: string,
  ): Promise<
    {
      fromStatus: string | null;
      toStatus: string;
      actorType: string;
      actorId: string | null;
      note: string | null;
    }[]
  > => prisma.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
  const dmsTo = (driver: Driver): string[] =>
    fake
      .callsTo('sendMessage')
      .filter((c) => c.payload.chat_id === Number(driver.telegramUserId))
      .map((c) => String(c.payload.text));

  /** Order yang sudah ditetapkan manual ke `holder`, siap diganti atau diubah statusnya. */
  async function held(): Promise<{ m: ManualFixture; holder: Driver }> {
    const m = await setupManual(app, prisma);
    const holder = await readyDriver(prisma, m.fix.zones.A, { name: 'Pemegang' });
    await manualCall(app, m.admin, m.fix.orderId, 'assign', {
      driverId: holder.id,
      reason: 'awal',
    }).expect(200);
    fake.reset();
    return { m, holder };
  }

  describe('POST /orders/:id/status (atas nama driver)', () => {
    it('OTW → JEMPUT → SELESAI oleh admin: riwayat ADMIN dengan alasan, driver diberi tahu, driver bebas setelah SELESAI', async () => {
      const { m, holder } = await held();
      const viewer = await createUserAndLogin(app, prisma, { role: Role.OWNER });
      const listener: Listener = await connectListener(baseUrl, viewer.session.accessToken);
      try {
        for (const status of ['HEADING_PICKUP', 'ON_TRIP', 'COMPLETED']) {
          await manualCall(app, m.admin, m.fix.orderId, 'status', {
            status,
            reason: 'HP driver mati',
          }).expect(200);
        }
        await listener.waitUntil((e) => e.name === 'driver.status_changed');

        expect(await order(m.fix.orderId)).toMatchObject({
          status: 'COMPLETED',
          driverId: holder.id,
        });
        expect(await driverRow(holder.id)).toMatchObject({
          workStatus: 'READY',
          zoneId: m.fix.zones.A,
        });
        const trail = (await events(m.fix.orderId)).slice(-3);
        expect(trail.map((e) => e.toStatus)).toEqual(['HEADING_PICKUP', 'ON_TRIP', 'COMPLETED']);
        expect(trail.every((e) => e.actorType === 'ADMIN' && e.actorId === m.admin.id)).toBe(true);
        expect(trail[0]?.note).toContain('atas nama driver oleh admin: HP driver mati');
        expect(dmsTo(holder)).toHaveLength(3);
        expect(dmsTo(holder)[0]).toContain('Admin mengubah status order #001 atas nama Anda');
        expect(
          listener.events.find((e) => e.name === 'order.status_changed')?.payload,
        ).toMatchObject({ actor: { id: m.admin.id } });
      } finally {
        listener.socket.close();
      }
    });

    it('status yang sudah tercapai tidak mengubah apa pun (tanpa riwayat dan DM baru)', async () => {
      const { m, holder } = await held();
      await manualCall(app, m.admin, m.fix.orderId, 'status', {
        status: 'HEADING_PICKUP',
        reason: 'HP driver mati',
      }).expect(200);
      const before = (await events(m.fix.orderId)).length;
      const dms = dmsTo(holder).length;

      await manualCall(app, m.admin, m.fix.orderId, 'status', {
        status: 'HEADING_PICKUP',
        reason: 'HP driver mati',
      }).expect(200);

      expect((await events(m.fix.orderId)).length).toBe(before);
      expect(dmsTo(holder)).toHaveLength(dms);
    });

    it('melompati langkah → 409; order tanpa driver → 409; order tidak ada → 404', async () => {
      const { m } = await held();
      const lone = await createOrderViaApi(app, m.fix.fx);
      await request(httpServer(app))
        .post(`/api/v1/orders/${lone.id}/confirm`)
        .set('Authorization', m.fix.fx.auth)
        .expect(200);

      expect(
        codeOf(
          await manualCall(app, m.admin, m.fix.orderId, 'status', {
            status: 'ON_TRIP',
            reason: 'HP driver mati',
          }).expect(409),
        ),
      ).toBe('ORDER_STATUS_INVALID');
      expect((await order(m.fix.orderId)).status).toBe('ASSIGNED');
      expect(
        codeOf(
          await manualCall(app, m.admin, lone.id, 'status', {
            status: 'HEADING_PICKUP',
            reason: 'HP driver mati',
          }).expect(409),
        ),
      ).toBe('ORDER_STATUS_INVALID');
      expect(
        codeOf(
          await manualCall(app, m.admin, 'tidak-ada', 'status', {
            status: 'HEADING_PICKUP',
            reason: 'HP driver mati',
          }).expect(404),
        ),
      ).toBe('ORDER_NOT_FOUND');
    });

    it.each(['CANCELLED', 'NEW', 'ASSIGNED', 'WAITING_DRIVER', 'SELESAI'])(
      'status tujuan %s ditolak (400): hanya langkah maju',
      async (status) => {
        const { m } = await held();

        await manualCall(app, m.admin, m.fix.orderId, 'status', {
          status,
          reason: 'HP driver mati',
        }).expect(400);
      },
    );

    it('setelah admin menjalankan OTW, tombol JEMPUT milik driver tetap berfungsi', async () => {
      const { m, holder } = await held();
      await manualCall(app, m.admin, m.fix.orderId, 'status', {
        status: 'HEADING_PICKUP',
        reason: 'HP driver mati',
      }).expect(200);

      await sendUpdate(
        app,
        callbackUpdate(`st:${m.fix.orderId}:pick`, Number(holder.telegramUserId)),
      );

      expect((await order(m.fix.orderId)).status).toBe('ON_TRIP');
    });
  });
});
