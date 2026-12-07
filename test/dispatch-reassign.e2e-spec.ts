import { INestApplication } from '@nestjs/common';
import { Driver } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ManualFixture, manualCall, readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createDriver, setOrderStatus } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { callbackUpdate, sendUpdate } from './helpers/telegram-updates';

const REASON = 'Driver lama motornya mogok';

describe('Dispatch manual: ganti driver dan status atas nama driver (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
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

  describe('POST /orders/:id/reassign', () => {
    it('teks siap salin beralih dari info driver ke driver diganti (FR-ORD-07)', async () => {
      const { m } = await held();
      const next = await readyDriver(prisma, m.fix.zones.B, { name: 'Pengganti' });
      const messages = async (): Promise<{ type: string; text: string }[]> => {
        const res = await request(httpServer(app))
          .get(`/api/v1/orders/${m.fix.orderId}/messages`)
          .set('Authorization', m.admin.auth)
          .expect(200);
        return (res.body as { data: { type: string; text: string }[] }).data;
      };
      expect(await messages()).toMatchObject([{ type: 'DRIVER_INFO' }]);

      await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
        driverId: next.id,
        reason: REASON,
      }).expect(200);

      const [changed] = await messages();
      expect(changed?.type).toBe('DRIVER_CHANGED');
      expect(changed?.text).toContain('Pengganti');
      expect(changed?.text).toContain(next.plate);
    });

    it('memindahkan order ke driver baru: ASSIGNED, driver lama READY lagi, keduanya diberi tahu, riwayat dua langkah, audit elevated', async () => {
      const { m, holder } = await held();
      const next = await readyDriver(prisma, m.fix.zones.B, { name: 'Pengganti' });

      const res = await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
        driverId: next.id,
        reason: REASON,
      }).expect(200);

      expect((res.body as { data: { status: string; driver: { id: string } } }).data).toMatchObject(
        { status: 'ASSIGNED', driver: { id: next.id } },
      );
      expect(await order(m.fix.orderId)).toMatchObject({ status: 'ASSIGNED', driverId: next.id });
      expect(await driverRow(next.id)).toMatchObject({ workStatus: 'BUSY', readySince: null });
      const old = await driverRow(holder.id);
      expect(old).toMatchObject({ workStatus: 'READY', zoneId: m.fix.zones.A });
      expect(old.readySince).not.toBeNull();
      const trail = (await events(m.fix.orderId)).slice(-2);
      expect(trail.map((e) => `${e.fromStatus}→${e.toStatus}`)).toEqual([
        'ASSIGNED→WAITING_DRIVER',
        'WAITING_DRIVER→ASSIGNED',
      ]);
      expect(trail.every((e) => e.actorType === 'ADMIN' && e.actorId === m.admin.id)).toBe(true);
      expect(trail[1]?.note).toContain(REASON);
      expect(dmsTo(holder).at(-1)).toContain('dialihkan admin');
      expect(dmsTo(next).at(-1)).toContain('Order #001');
      expect(
        await prisma.auditLog.findFirstOrThrow({ where: { action: 'order.reassign' } }),
      ).toMatchObject({ elevated: true, reason: REASON });
      expect(
        await prisma.dispatchRound.count({ where: { orderId: m.fix.orderId, mode: 'MANUAL' } }),
      ).toBe(2);
    });

    it('order yang sudah OTW (HEADING_PICKUP) juga bisa diganti; statusnya kembali ASSIGNED untuk driver baru', async () => {
      const { m, holder } = await held();
      await sendUpdate(
        app,
        callbackUpdate(`st:${m.fix.orderId}:otw`, Number(holder.telegramUserId)),
      );
      expect((await order(m.fix.orderId)).status).toBe('HEADING_PICKUP');
      const next = await readyDriver(prisma, m.fix.zones.A);

      await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
        driverId: next.id,
        reason: REASON,
      }).expect(200);

      expect(await order(m.fix.orderId)).toMatchObject({ status: 'ASSIGNED', driverId: next.id });
    });

    it('driver yang sama → 409 DISPATCH_SAME_DRIVER', async () => {
      const { m, holder } = await held();

      expect(
        codeOf(
          await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
            driverId: holder.id,
            reason: REASON,
          }).expect(409),
        ),
      ).toBe('DISPATCH_SAME_DRIVER');
    });

    it.each(['OFF', 'BREAK', 'BUSY'] as const)(
      'driver baru %s → 409 DRIVER_NOT_AVAILABLE dan tidak ada yang berubah',
      async (workStatus) => {
        const { m, holder } = await held();
        const next = await createDriver(prisma, {
          accountStatus: 'ACTIVE',
          telegramUserId: 7300n,
          workStatus,
          zoneId: workStatus === 'OFF' ? null : m.fix.zones.A,
        });
        const before = (await events(m.fix.orderId)).length;

        const res = await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
          driverId: next.id,
          reason: REASON,
        }).expect(409);

        expect(codeOf(res)).toBe('DRIVER_NOT_AVAILABLE');
        expect(await order(m.fix.orderId)).toMatchObject({
          status: 'ASSIGNED',
          driverId: holder.id,
        });
        expect((await driverRow(holder.id)).workStatus).toBe('BUSY');
        expect((await events(m.fix.orderId)).length).toBe(before);
      },
    );

    it.each(['CONFIRMED', 'WAITING_DRIVER', 'ON_TRIP', 'COMPLETED', 'CANCELLED'] as const)(
      'order berstatus %s → 409 ORDER_STATUS_INVALID',
      async (status) => {
        const { m } = await held();
        await setOrderStatus(prisma, m.fix.orderId, status);
        const next = await readyDriver(prisma, m.fix.zones.A);

        expect(
          codeOf(
            await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
              driverId: next.id,
              reason: REASON,
            }).expect(409),
          ),
        ).toBe('ORDER_STATUS_INVALID');
      },
    );

    it('order atau driver tidak ada → 404', async () => {
      const { m } = await held();
      const next = await readyDriver(prisma, m.fix.zones.A);

      expect(
        codeOf(
          await manualCall(app, m.admin, 'tidak-ada', 'reassign', {
            driverId: next.id,
            reason: REASON,
          }).expect(404),
        ),
      ).toBe('ORDER_NOT_FOUND');
      expect(
        codeOf(
          await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
            driverId: 'tidak-ada',
            reason: REASON,
          }).expect(404),
        ),
      ).toBe('DRIVER_NOT_FOUND');
    });

    it('tombol lama driver sebelumnya tidak berlaku lagi ("bukan milik Anda")', async () => {
      const { m, holder } = await held();
      const next = await readyDriver(prisma, m.fix.zones.A);
      await manualCall(app, m.admin, m.fix.orderId, 'reassign', {
        driverId: next.id,
        reason: REASON,
      }).expect(200);
      fake.reset();

      await sendUpdate(
        app,
        callbackUpdate(`st:${m.fix.orderId}:otw`, Number(holder.telegramUserId)),
      );

      expect((await order(m.fix.orderId)).status).toBe('ASSIGNED');
      const edit = fake.callsTo('editMessageText').at(-1)?.payload.text;
      expect(edit).toContain('bukan milik Anda');
    });

    it('dua penggantian serentak ke driver berbeda: tidak pernah ada driver ganda; hanya driver terakhir yang BUSY dan memegang order', async () => {
      const { m, holder } = await held();
      const a = await readyDriver(prisma, m.fix.zones.A);
      const b = await readyDriver(prisma, m.fix.zones.B);

      const results = await Promise.all([
        manualCall(app, m.admin, m.fix.orderId, 'reassign', { driverId: a.id, reason: REASON }),
        manualCall(app, m.admin, m.fix.orderId, 'reassign', { driverId: b.id, reason: REASON }),
      ]);

      // Bisa berurutan (holder→a→b, keduanya 200) atau bentrok (satu 409); hasil akhirnya harus selalu konsisten.
      expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
      expect(results.some((r) => r.status === 200)).toBe(true);
      const busy = await prisma.driver.findMany({
        where: { id: { in: [holder.id, a.id, b.id] }, workStatus: 'BUSY' },
        select: { id: true },
      });
      expect(busy).toHaveLength(1);
      expect((await order(m.fix.orderId)).driverId).toBe(busy[0]?.id);
      expect(
        await prisma.order.count({ where: { status: 'ASSIGNED', driverId: { not: null } } }),
      ).toBe(1);
    });
  });
});
