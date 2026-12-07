import {} from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import request from 'supertest';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import {} from '../src/modules/dispatch/dispatch-round.service';
import {} from '../src/modules/queue/queue.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { dispatchOrder, manualCall, readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createDriver, createUserAndLogin, setOrderStatus } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';

const GROUP_ID = -1009999999999;
const REASON = 'HP driver mati, dihubungi lewat telepon';

describe('Dispatch manual: kandidat, assign, dan take-over (e2e)', () => {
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

  describe('POST /orders/:id/assign', () => {
    it('menetapkan driver pilihan admin (bukan peringkat teratas): ASSIGNED, riwayat ADMIN, ronde MANUAL, DM, audit elevated', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      await readyDriver(prisma, fix.zones.A, { name: 'Terbaik' });
      const chosen = await readyDriver(prisma, fix.zones.C, { name: 'Pilihan Admin' });
      fake.reset();

      const res = await manualCall(app, admin, fix.orderId, 'assign', {
        driverId: chosen.id,
        reason: REASON,
      }).expect(200);

      expect((res.body as { data: { status: string; driver: { id: string } } }).data).toMatchObject(
        { status: 'ASSIGNED', driver: { id: chosen.id } },
      );
      expect(await order(fix.orderId)).toMatchObject({ status: 'ASSIGNED', driverId: chosen.id });
      expect(await driverRow(chosen.id)).toMatchObject({ workStatus: 'BUSY', readySince: null });
      const trail = (await events(fix.orderId)).slice(-2);
      expect(trail[0]).toMatchObject({
        fromStatus: 'CONFIRMED',
        toStatus: 'WAITING_DRIVER',
        actorType: 'ADMIN',
        actorId: admin.id,
      });
      expect(trail[1]).toMatchObject({
        fromStatus: 'WAITING_DRIVER',
        toStatus: 'ASSIGNED',
        actorType: 'ADMIN',
      });
      expect(trail[1]?.note).toContain(REASON);
      expect(
        await prisma.dispatchRound.findFirstOrThrow({ where: { orderId: fix.orderId } }),
      ).toMatchObject({
        mode: 'MANUAL',
        status: 'CLOSED',
        winnerDriverId: chosen.id,
        decidedBy: 'ADMIN',
        decidedByUserId: admin.id,
        reason: REASON,
      });
      const dm = fake
        .callsTo('sendMessage')
        .find((c) => c.payload.chat_id === Number(chosen.telegramUserId))?.payload as {
        text: string;
        reply_markup: { inline_keyboard: { callback_data: string }[][] };
      };
      expect(dm.text).toContain('Order #001');
      expect(dm.reply_markup.inline_keyboard.flat()[0]?.callback_data).toBe(
        `st:${fix.orderId}:otw`,
      );
      expect(fake.callsTo('sendMessage').some((c) => c.payload.chat_id === GROUP_ID)).toBe(false);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.assign_manual' },
      });
      expect(audit).toMatchObject({
        elevated: true,
        reason: REASON,
        userId: admin.id,
        entityId: fix.orderId,
      });
      expect(audit.data).toMatchObject({ elevationId: expect.any(String) as string });
    });

    it('tanpa elevation token → 403 dan tidak ada yang berubah', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);

      const res = await manualCall(app, { auth: admin.auth }, fix.orderId, 'assign', {
        driverId: driver.id,
        reason: REASON,
      }).expect(403);

      expect(codeOf(res)).toBe('ELEVATION_REQUIRED');
      expect(await order(fix.orderId)).toMatchObject({ status: 'CONFIRMED', driverId: null });
      expect((await driverRow(driver.id)).workStatus).toBe('READY');
    });

    it.each([
      ['alasan kosong', { reason: '' }],
      ['alasan terlalu pendek', { reason: 'ok' }],
      ['alasan tanpa field', {}],
      ['field tak dikenal', { reason: REASON, status: 'ASSIGNED' }],
    ])('%s → 400', async (_label, extra) => {
      const { fix, admin } = await setupManual(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);

      await manualCall(app, admin, fix.orderId, 'assign', { driverId: driver.id, ...extra }).expect(
        400,
      );

      expect((await order(fix.orderId)).status).toBe('CONFIRMED');
    });

    it.each(['OFF', 'BREAK', 'BUSY'] as const)(
      'driver %s → 409 DRIVER_NOT_AVAILABLE dan seluruh transaksi dibatalkan (order tetap CONFIRMED)',
      async (workStatus) => {
        const { fix, admin } = await setupManual(app, prisma);
        const driver = await createDriver(prisma, {
          accountStatus: 'ACTIVE',
          telegramUserId: 7100n,
          workStatus,
          zoneId: workStatus === 'OFF' ? null : fix.zones.A,
        });

        const res = await manualCall(app, admin, fix.orderId, 'assign', {
          driverId: driver.id,
          reason: REASON,
        }).expect(409);

        expect(codeOf(res)).toBe('DRIVER_NOT_AVAILABLE');
        expect((await order(fix.orderId)).status).toBe('CONFIRMED');
        expect(await prisma.dispatchRound.count()).toBe(0);
        expect((await events(fix.orderId)).map((e) => e.toStatus)).not.toContain('WAITING_DRIVER');
      },
    );

    it('driver tertangguhkan atau belum aktif ditolak; driver tidak ada → 404', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const suspended = await createDriver(prisma, {
        accountStatus: 'SUSPENDED',
        telegramUserId: 7101n,
      });

      expect(
        codeOf(
          await manualCall(app, admin, fix.orderId, 'assign', {
            driverId: suspended.id,
            reason: REASON,
          }).expect(409),
        ),
      ).toBe('DRIVER_NOT_AVAILABLE');
      expect(
        codeOf(
          await manualCall(app, admin, fix.orderId, 'assign', {
            driverId: 'tidak-ada',
            reason: REASON,
          }).expect(404),
        ),
      ).toBe('DRIVER_NOT_FOUND');
    });

    it.each(['NEW', 'ASSIGNED', 'COMPLETED', 'CANCELLED'] as const)(
      'order berstatus %s → 409 DISPATCH_NOT_AVAILABLE',
      async (status) => {
        const { fix, admin } = await setupManual(app, prisma);
        const driver = await readyDriver(prisma, fix.zones.A);
        await setOrderStatus(prisma, fix.orderId, status);

        expect(
          codeOf(
            await manualCall(app, admin, fix.orderId, 'assign', {
              driverId: driver.id,
              reason: REASON,
            }).expect(409),
          ),
        ).toBe('DISPATCH_NOT_AVAILABLE');
      },
    );

    it('ada ronde otomatis terbuka → 409 DISPATCH_ROUND_OPEN (harus take-over), ronde tidak tersentuh', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
      const driver = await readyDriver(prisma, fix.zones.A);

      const res = await manualCall(app, admin, fix.orderId, 'assign', {
        driverId: driver.id,
        reason: REASON,
      }).expect(409);

      expect(codeOf(res)).toBe('DISPATCH_ROUND_OPEN');
      expect(
        (await prisma.dispatchRound.findFirstOrThrow({ where: { orderId: fix.orderId } })).status,
      ).toBe('OPEN');
    });

    it('order terkunci menunggu transfer → 409 PREPAY_REQUIRED', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      await prisma.order.update({
        where: { id: fix.orderId },
        data: { prepayRequired: true, prepaidConfirmed: false },
      });
      const driver = await readyDriver(prisma, fix.zones.A);

      expect(
        codeOf(
          await manualCall(app, admin, fix.orderId, 'assign', {
            driverId: driver.id,
            reason: REASON,
          }).expect(409),
        ),
      ).toBe('PREPAY_REQUIRED');
      expect((await order(fix.orderId)).status).toBe('CONFIRMED');
    });

    it('order WAITING_DRIVER yang dispatch otomatisnya menyerah (NO_DRIVER) bisa ditetapkan manual', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
      const closer = app.get(DispatchCloseService);
      for (let i = 0; i < 2; i += 1) {
        const open = await prisma.dispatchRound.findFirstOrThrow({
          where: { orderId: fix.orderId, status: 'OPEN' },
        });
        await closer.close(open.id, 'CLOSE');
      }
      const driver = await readyDriver(prisma, fix.zones.B);

      await manualCall(app, admin, fix.orderId, 'assign', {
        driverId: driver.id,
        reason: REASON,
      }).expect(200);

      expect(await order(fix.orderId)).toMatchObject({ status: 'ASSIGNED', driverId: driver.id });
    });

    it('order luar zona boleh ditetapkan manual walau aturan otomatis tidak mengizinkan', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      await prisma.order.update({ where: { id: fix.orderId }, data: { isOutOfZone: true } });
      const driver = await readyDriver(prisma, fix.zones.A);

      await manualCall(app, admin, fix.orderId, 'assign', {
        driverId: driver.id,
        reason: REASON,
      }).expect(200);
    });

    it('dua admin menetapkan driver berbeda serentak: tepat satu berhasil', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const first = await readyDriver(prisma, fix.zones.A);
      const second = await readyDriver(prisma, fix.zones.B);

      const results = await Promise.all([
        manualCall(app, admin, fix.orderId, 'assign', { driverId: first.id, reason: REASON }),
        manualCall(app, admin, fix.orderId, 'assign', { driverId: second.id, reason: REASON }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.orderEvent.count({ where: { orderId: fix.orderId, toStatus: 'ASSIGNED' } }),
      ).toBe(1);
      const busy = await prisma.driver.count({
        where: { id: { in: [first.id, second.id] }, workStatus: 'BUSY' },
      });
      expect(busy).toBe(1);
    });

    it('dashboard menerima dispatch.assigned (ADMIN), pembaruan order dan driver', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      const viewer = await createUserAndLogin(app, prisma, { role: Role.OWNER });
      const listener: Listener = await connectListener(baseUrl, viewer.session.accessToken);
      try {
        await manualCall(app, admin, fix.orderId, 'assign', {
          driverId: driver.id,
          reason: REASON,
        }).expect(200);
        await listener.waitUntil(
          (e) =>
            e.name === 'order.status_changed' && (e.payload as { to: string }).to === 'ASSIGNED',
        );

        expect(listener.events.find((e) => e.name === 'dispatch.assigned')?.payload).toEqual({
          orderId: fix.orderId,
          driverId: driver.id,
          decidedBy: 'ADMIN',
        });
        const change = listener.events
          .filter((e) => e.name === 'order.status_changed')
          .map((e) => e.payload)
          .at(-1);
        expect(change).toMatchObject({ to: 'ASSIGNED', actor: { id: admin.id } });
        expect(listener.names()).toContain('driver.status_changed');
      } finally {
        listener.socket.close();
      }
    });
  });
});
