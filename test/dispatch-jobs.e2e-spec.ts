import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { openRoundFor, readyDriver, setSettings } from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

describe('Dispatch otomatis: job BullMQ dan jaminan database (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const closer = (): DispatchCloseService => app.get(DispatchCloseService);
  const roundsOf = (orderId: string): Promise<{ id: string; status: string; attempt: number }[]> =>
    prisma.dispatchRound.findMany({
      where: { orderId },
      orderBy: { opensAt: 'asc' },
      select: { id: true, status: true, attempt: true },
    });

  describe('job BullMQ sungguhan', () => {
    const waitFor = async (check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await check()) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };

    it('penetapan cepat: satu peminat ditetapkan oleh job tertunda tanpa menunggu akhir jendela', async () => {
      await setSettings(app, prisma, { 'dispatch.windowSec': 20, 'dispatch.fastAssignSec': 1 });
      const { fix, roundId } = await openRoundFor(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);

      await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
      const assigned = await waitFor(
        async () =>
          (await prisma.order.findUniqueOrThrow({ where: { id: fix.orderId } })).status ===
          'ASSIGNED',
        6_000,
      );

      expect(assigned).toBe(true);
      expect(
        (await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } })).status,
      ).toBe('CLOSED');
    }, 15_000);

    it('akhir jendela: job penutup mengakhiri ronde tanpa peminat dan membuka ronde ulang', async () => {
      await setSettings(app, prisma, { 'dispatch.windowSec': 5, 'dispatch.fastAssignSec': 1 });
      const { fix } = await openRoundFor(app, prisma);

      const reopened = await waitFor(
        async () => (await roundsOf(fix.orderId)).length === 2,
        12_000,
      );

      expect(reopened).toBe(true);
      expect(await roundsOf(fix.orderId)).toMatchObject([
        { status: 'EXPIRED', attempt: 1 },
        { status: 'OPEN', attempt: 2 },
      ]);
    }, 20_000);
  });

  describe('jaminan database (NFR-03)', () => {
    it('satu order hanya boleh satu ronde terbuka', async () => {
      const { fix } = await openRoundFor(app, prisma);

      await expect(
        prisma.dispatchRound.create({ data: { orderId: fix.orderId, mode: 'AUTO' } }),
      ).rejects.toThrow();
    });

    it('satu driver tidak boleh memegang dua order aktif', async () => {
      const { fix, roundId } = await openRoundFor(app, prisma);
      const driver = await readyDriver(prisma, fix.zones.A);
      await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
      await closer().close(roundId, 'CLOSE');
      const customer = await prisma.customer.create({ data: { phone: '6281200000066' } });
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });

      await expect(
        prisma.order.create({
          data: {
            code: '261207-555',
            dateKey: '261207',
            dailyNumber: 555,
            service: 'OJEK',
            status: 'ASSIGNED',
            customerId: customer.id,
            pickupText: 'x',
            dropText: 'y',
            pickupZoneId: fix.zones.A,
            distanceMeters: 1000,
            fare: 5000,
            isOutOfZone: false,
            createdById: admin.user.id,
            driverId: driver.id,
          },
        }),
      ).rejects.toThrow();
    });

    it('order yang ditetapkan atau berjalan wajib punya driver', async () => {
      const { fix } = await openRoundFor(app, prisma);

      await expect(
        prisma.order.update({ where: { id: fix.orderId }, data: { status: 'ASSIGNED' } }),
      ).rejects.toThrow();
    });
  });
});
