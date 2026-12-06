import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { DISPATCH_QUEUE } from '../src/modules/queue/queue.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import {
  DispatchFixture,
  dispatchOrder,
  openRoundFor,
  readyDriver,
} from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';

const GROUP_ID = -1009999999999;
const REMINDERS = 3;

describe('Dispatch otomatis: ronde ulang, NO_DRIVER, penyapu, dan job (e2e)', () => {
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

  const closer = (): DispatchCloseService => app.get(DispatchCloseService);
  const queue = (): Queue => app.get<Queue>(getQueueToken(DISPATCH_QUEUE));
  const roundsOf = (
    orderId: string,
  ): Promise<{ id: string; status: string; attempt: number; reason: string | null }[]> =>
    prisma.dispatchRound.findMany({
      where: { orderId },
      orderBy: { opensAt: 'asc' },
      select: { id: true, status: true, attempt: true, reason: true },
    });
  const cardOf = async (
    fix: DispatchFixture,
  ): Promise<{
    alert: { type: string } | null;
    round: { attempt: number } | null;
    status: string;
  }> =>
    (
      (
        await request(httpServer(app))
          .get(`/api/v1/orders/${fix.orderId}`)
          .set('Authorization', fix.fx.auth)
          .expect(200)
      ).body as {
        data: { alert: { type: string } | null; round: { attempt: number } | null; status: string };
      }
    ).data;
  const expireFirstRound = async (): Promise<{ fix: DispatchFixture; roundId: string }> => {
    const opened = await openRoundFor(app, prisma);
    await closer().close(opened.roundId, 'CLOSE');
    return opened;
  };

  describe('ronde ulang (PRD 7.5)', () => {
    it('ronde pertama tanpa peminat: kedaluwarsa, ronde ke-2 dibuka dengan tanda 🔔, order tetap menunggu', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      expect(await roundsOf(fix.orderId)).toMatchObject([
        { status: 'EXPIRED', attempt: 1 },
        { status: 'OPEN', attempt: 2 },
      ]);
      const post = fake.callsTo('sendMessage')[0]?.payload as { chat_id: number; text: string };
      expect(post.chat_id).toBe(GROUP_ID);
      expect(post.text).toContain('🔔');
      expect(fake.texts().some((t) => t.includes('Dicari ulang'))).toBe(true);
      expect(await cardOf(fix)).toMatchObject({
        status: 'WAITING_DRIVER',
        alert: null,
        round: { attempt: 2 },
      });
    });

    it('ronde ulang mengirim DM pengingat ke 3 driver READY teratas saja', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const drivers = [
        await readyDriver(prisma, fix.zones.C, { waitingMinutes: 100 }),
        await readyDriver(prisma, fix.zones.A, { waitingMinutes: 5 }),
        await readyDriver(prisma, fix.zones.B, { waitingMinutes: 50 }),
        await readyDriver(prisma, fix.zones.A, { waitingMinutes: 20 }),
      ];
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      const dmTargets = fake
        .callsTo('sendMessage')
        .map((c) => c.payload.chat_id as number)
        .filter((id) => id !== GROUP_ID);
      const expectedOrder = [drivers[3], drivers[1], drivers[2]].map((d) =>
        Number(d?.telegramUserId),
      );
      expect(dmTargets).toHaveLength(REMINDERS);
      expect(dmTargets).toEqual(expectedOrder);
    });

    it('driver yang pernah ditetapkan lalu mundur tidak ikut dikirimi pengingat ronde ulang', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const quitter = await readyDriver(prisma, fix.zones.A, { waitingMinutes: 90 });
      const other = await readyDriver(prisma, fix.zones.A, { waitingMinutes: 10 });
      await prisma.dispatchRound.create({
        data: {
          orderId: fix.orderId,
          mode: 'AUTO',
          status: 'CLOSED',
          winnerDriverId: quitter.id,
          closedAt: new Date(Date.now() - 60_000),
          opensAt: new Date(Date.now() - 120_000),
        },
      });
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      const dmTargets = fake
        .callsTo('sendMessage')
        .map((c) => c.payload.chat_id as number)
        .filter((id) => id !== GROUP_ID);
      expect(dmTargets).toEqual([Number(other.telegramUserId)]);
    });

    it('ronde ke-2 kedaluwarsa: dispatch menyerah — tidak ada ronde ke-3, alert NO_DRIVER, event dispatch.no_driver', async () => {
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const listener: Listener = await connectListener(baseUrl, admin.session.accessToken);
      try {
        const { fix } = await expireFirstRound();
        const second = (await roundsOf(fix.orderId))[1];

        await closer().close(second?.id ?? '', 'CLOSE');
        await listener.waitUntil((e) => e.name === 'dispatch.no_driver');

        expect(await roundsOf(fix.orderId)).toHaveLength(2);
        expect((await roundsOf(fix.orderId))[1]).toMatchObject({ status: 'EXPIRED', attempt: 2 });
        expect(await cardOf(fix)).toMatchObject({
          status: 'WAITING_DRIVER',
          alert: { type: 'NO_DRIVER' },
          round: null,
        });
        expect(listener.events.find((e) => e.name === 'dispatch.no_driver')?.payload).toEqual({
          orderId: fix.orderId,
        });
        await listener.waitUntil((e) => e.name === 'alert.raised');
        expect(listener.events.find((e) => e.name === 'alert.raised')?.payload).toMatchObject({
          type: 'NO_DRIVER',
          orderId: fix.orderId,
        });
        expect(fake.texts().some((t) => t.includes('Admin akan menanganinya'))).toBe(true);
      } finally {
        listener.socket.close();
      }
    });

    it('setelah NO_DRIVER admin bisa mengirim ulang; alert padam begitu ronde baru terbuka', async () => {
      const { fix } = await expireFirstRound();
      await closer().close((await roundsOf(fix.orderId))[1]?.id ?? '', 'CLOSE');
      expect((await cardOf(fix)).alert?.type).toBe('NO_DRIVER');

      await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);

      expect(await cardOf(fix)).toMatchObject({ alert: null, round: { attempt: 1 } });
    });

    it('ronde ulang gagal diposting: tercatat sebagai percobaan kedua yang gagal, alert NO_DRIVER, bukan menggantung', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      fake.failNext(1, 500, 'sendMessage');

      await closer().close(roundId, 'CLOSE');

      const rounds = await roundsOf(fix.orderId);
      expect(rounds.at(-1)).toMatchObject({
        status: 'EXPIRED',
        attempt: 2,
        reason: 'Gagal membuka ronde ulang',
      });
      expect((await cardOf(fix)).alert?.type).toBe('NO_DRIVER');
      expect(rounds.filter((r) => r.status === 'OPEN')).toHaveLength(0);
    });

    it('peminat yang semuanya tidak sah (OFF) membuat ronde kedaluwarsa lalu diulang', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
      await prisma.driver.update({
        where: { id: driver.id },
        data: { workStatus: 'OFF', zoneId: null, readySince: null },
      });

      await closer().close(roundId, 'CLOSE');

      expect(await roundsOf(fix.orderId)).toMatchObject([
        { status: 'EXPIRED' },
        { status: 'OPEN', attempt: 2 },
      ]);
      expect((await prisma.dispatchInterest.findFirstOrThrow()).result).toBe('INELIGIBLE');
    });
  });

  describe('penyapu ronde yang job-nya hilang', () => {
    it('menutup ronde OPEN yang lewat batas (+ jeda), tidak menyentuh yang belum', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
      await queue().obliterate({ force: true });

      expect(await closer().closeOverdue()).toBe(0);
      await prisma.dispatchRound.update({
        where: { id: roundId },
        data: { closesAt: new Date(Date.now() - 60_000) },
      });
      expect(await closer().closeOverdue()).toBe(1);

      expect((await prisma.order.findUniqueOrThrow({ where: { id: fix.orderId } })).driverId).toBe(
        driver.id,
      );
      expect(await closer().closeOverdue()).toBe(0);
    });

    it('baru lewat beberapa detik (dalam masa jeda) belum disapu agar tidak berebut dengan job normal', async () => {
      const { roundId } = await openRoundFor(app, prisma);
      await prisma.dispatchRound.update({
        where: { id: roundId },
        data: { closesAt: new Date(Date.now() - 3_000) },
      });

      expect(await closer().closeOverdue()).toBe(0);
    });
  });

  describe('pembatalan order oleh admin', () => {
    const cancel = (fix: DispatchFixture): request.Test =>
      request(httpServer(app))
        .post(`/api/v1/orders/${fix.orderId}/cancel`)
        .set('Authorization', fix.fx.auth)
        .send({ reason: 'customer batal' });

    it('saat ronde masih terbuka: ronde dibatalkan, pesan grup diubah, penutupan berikutnya tidak berbuat apa-apa', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
      fake.reset();

      await cancel(fix).expect(200);
      await closer().close(roundId, 'CLOSE');

      expect(
        (await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } })).status,
      ).toBe('CANCELLED');
      expect(fake.texts().some((t) => t.includes('dibatalkan'))).toBe(true);
      expect((await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).workStatus).toBe(
        'READY',
      );
      expect(await roundsOf(fix.orderId)).toHaveLength(1);
    });

    it('saat sudah ASSIGNED: driver kembali READY di zonanya, mendapat DM, dan dashboard dikabari', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
      await closer().close(roundId, 'CLOSE');
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const listener = await connectListener(baseUrl, admin.session.accessToken);
      fake.reset();

      try {
        await cancel(fix).expect(200);
        await listener.waitUntil((e) => e.name === 'driver.status_changed');

        const row = await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } });
        expect(row).toMatchObject({ workStatus: 'READY', zoneId: fix.zones.A });
        expect(row.readySince).not.toBeNull();
        expect(fake.texts().some((t) => t.includes('dibatalkan oleh admin'))).toBe(true);
        expect(
          listener.events.find((e) => e.name === 'driver.status_changed')?.payload,
        ).toMatchObject({ driverId: driver.id, workStatus: 'READY' });
        expect((await prisma.order.findUniqueOrThrow({ where: { id: fix.orderId } })).status).toBe(
          'CANCELLED',
        );
      } finally {
        listener.socket.close();
      }
    });
  });
});
