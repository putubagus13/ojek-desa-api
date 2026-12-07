import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { DISPATCH_QUEUE } from '../src/modules/queue/queue.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { dispatchOrder, manualCall, readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createDriver, createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';

const GROUP_ID = -1009999999999;
const REASON = 'HP driver mati, dihubungi lewat telepon';

describe('Dispatch manual: take-over dan akses (e2e)', () => {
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

  describe('POST /orders/:id/take-over', () => {
    async function openAuto(): Promise<{
      fix: Awaited<ReturnType<typeof setupManual>>['fix'];
      admin: Awaited<ReturnType<typeof setupManual>>['admin'];
      roundId: string;
    }> {
      const { fix, admin } = await setupManual(app, prisma);
      await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
      const round = await prisma.dispatchRound.findFirstOrThrow({
        where: { orderId: fix.orderId },
      });
      return { fix, admin, roundId: round.id };
    }

    it('menghentikan ronde otomatis (CANCELLED oleh ADMIN), mengubah pesan grup, menghapus job, lalu menetapkan driver', async () => {
      const { fix, admin, roundId } = await openAuto();
      const queue = app.get<Queue>(getQueueToken(DISPATCH_QUEUE));
      const driver = await readyDriver(prisma, fix.zones.A, { name: 'Made' });
      expect(await queue.getJob(`close_${roundId}`)).toBeDefined();
      fake.reset();

      await manualCall(app, admin, fix.orderId, 'take-over', {
        driverId: driver.id,
        reason: REASON,
      }).expect(200);

      expect(
        await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } }),
      ).toMatchObject({
        status: 'CANCELLED',
        decidedBy: 'ADMIN',
        decidedByUserId: admin.id,
        reason: `Diambil alih admin: ${REASON}`,
      });
      expect(await order(fix.orderId)).toMatchObject({ status: 'ASSIGNED', driverId: driver.id });
      const edit = fake.callsTo('editMessageText')[0]?.payload as {
        chat_id: number;
        message_id: number;
        text: string;
        reply_markup: { inline_keyboard: unknown[] };
      };
      expect(edit).toMatchObject({ chat_id: GROUP_ID, message_id: 1 });
      expect(edit.text).toBe(`✅ #001 → Made (${driver.plate}) (manual)`);
      expect(edit.reply_markup.inline_keyboard).toEqual([]);
      expect(await queue.getJob(`close_${roundId}`)).toBeUndefined();
      expect(
        await prisma.dispatchRound.count({ where: { orderId: fix.orderId, mode: 'MANUAL' } }),
      ).toBe(1);
    });

    it('peminat ronde yang diambil alih tidak bisa lagi menekan AMBIL, dan penutupan lama tidak berbuat apa-apa', async () => {
      const { fix, admin, roundId } = await openAuto();
      const interested = await readyDriver(prisma, fix.zones.B);
      const chosen = await readyDriver(prisma, fix.zones.A);
      await app.get(DispatchRoundService).recordInterest(interested.id, roundId);

      await manualCall(app, admin, fix.orderId, 'take-over', {
        driverId: chosen.id,
        reason: REASON,
      }).expect(200);
      const late = await app.get(DispatchRoundService).recordInterest(interested.id, roundId);
      await app.get(DispatchCloseService).close(roundId, 'CLOSE');

      expect(late).toEqual({ status: 'ROUND_CLOSED' });
      expect((await order(fix.orderId)).driverId).toBe(chosen.id);
      expect((await driverRow(interested.id)).workStatus).toBe('READY');
    });

    it('tanpa ronde terbuka → 409 DISPATCH_NO_OPEN_ROUND', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);

      expect(
        codeOf(
          await manualCall(app, admin, fix.orderId, 'take-over', {
            driverId: driver.id,
            reason: REASON,
          }).expect(409),
        ),
      ).toBe('DISPATCH_NO_OPEN_ROUND');
    });

    it('driver tidak READY → 409 dan ronde otomatis tetap berjalan (transaksi dibatalkan)', async () => {
      const { fix, admin, roundId } = await openAuto();
      const off = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: 7200n,
        workStatus: 'OFF',
      });

      expect(
        codeOf(
          await manualCall(app, admin, fix.orderId, 'take-over', {
            driverId: off.id,
            reason: REASON,
          }).expect(409),
        ),
      ).toBe('DRIVER_NOT_AVAILABLE');
      expect(
        (await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } })).status,
      ).toBe('OPEN');
    });

    it('berebut dengan penutupan otomatis: tepat satu penetapan, tidak ada dua driver', async () => {
      const { fix, admin, roundId } = await openAuto();
      const auto = await readyDriver(prisma, fix.zones.A);
      const manual = await readyDriver(prisma, fix.zones.B);
      await app.get(DispatchRoundService).recordInterest(auto.id, roundId);

      await Promise.all([
        app.get(DispatchCloseService).close(roundId, 'CLOSE'),
        manualCall(app, admin, fix.orderId, 'take-over', { driverId: manual.id, reason: REASON }),
      ]);

      expect(
        await prisma.orderEvent.count({ where: { orderId: fix.orderId, toStatus: 'ASSIGNED' } }),
      ).toBe(1);
      const held = await prisma.driver.count({
        where: { id: { in: [auto.id, manual.id] }, workStatus: 'BUSY' },
      });
      expect(held).toBe(1);
    });
  });

  describe('akses semua aksi manual', () => {
    it.each(['assign', 'take-over', 'reassign', 'status'] as const)(
      '%s: tanpa elevation 403, COORDINATOR 403, tanpa login 401',
      async (action) => {
        const { fix, admin } = await setupManual(app, prisma);
        const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
        const body =
          action === 'status'
            ? { status: 'HEADING_PICKUP', reason: REASON }
            : { driverId: 'x', reason: REASON };

        expect(
          codeOf(
            await manualCall(app, { auth: admin.auth }, fix.orderId, action, body).expect(403),
          ),
        ).toBe('ELEVATION_REQUIRED');
        await manualCall(
          app,
          { auth: coordinator.auth, token: admin.token },
          fix.orderId,
          action,
          body,
        ).expect(403);
        await request(httpServer(app))
          .post(`/api/v1/orders/${fix.orderId}/${action}`)
          .send(body)
          .expect(401);
      },
    );

    it('ADMIN yang shift-nya sudah berakhir ditolak walau elevation token masih berlaku', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      await request(httpServer(app))
        .post('/api/v1/shifts/end')
        .set('Authorization', admin.auth)
        .send({ handoverNote: 'selesai' })
        .expect(200);

      expect(
        codeOf(
          await manualCall(app, admin, fix.orderId, 'assign', {
            driverId: driver.id,
            reason: REASON,
          }).expect(403),
        ),
      ).toBe('ACTIVE_SHIFT_REQUIRED');
    });
  });
});
