import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { localDateKey } from '../src/modules/orders/order-code';
import { SettingsService } from '../src/modules/settings/settings.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import {
  createAdminOnShift,
  createDriver,
  createUserAndLogin,
  createZone,
} from './helpers/factories';

describe('Panel driver (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const timezone = async (): Promise<string> =>
    (await app.get(SettingsService).getValues())['app.timezone'];

  describe('GET /drivers/live (FR-DRV-05)', () => {
    it('hanya driver ACTIVE, terurut, tanpa nomor telepon; COORDINATOR boleh', async () => {
      const zone = await createZone(prisma);
      const early = new Date(Date.now() - 30 * 60_000);
      await createDriver(prisma, { name: 'Off', accountStatus: 'ACTIVE', telegramUserId: 1n });
      await createDriver(prisma, {
        name: 'Ready Baru',
        accountStatus: 'ACTIVE',
        telegramUserId: 2n,
        workStatus: 'READY',
        zoneId: zone.id,
        readySince: new Date(),
      });
      await createDriver(prisma, {
        name: 'Ready Lama',
        accountStatus: 'ACTIVE',
        telegramUserId: 3n,
        workStatus: 'READY',
        zoneId: zone.id,
        readySince: early,
      });
      await createDriver(prisma, { name: 'Pending' });
      await createDriver(prisma, { name: 'Skors', accountStatus: 'SUSPENDED', telegramUserId: 4n });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      const res = await api()
        .get('/api/v1/drivers/live')
        .set('Authorization', coordinator.auth)
        .expect(200);

      const list = (
        res.body as {
          data: {
            name: string;
            waitingMinutes: number | null;
            todayOrders: number;
            zone: { code: string } | null;
          }[];
        }
      ).data;
      expect(list.map((d) => d.name)).toEqual(['Ready Lama', 'Ready Baru', 'Off']);
      expect(list[0]).toMatchObject({ waitingMinutes: 30, todayOrders: 0, zone: { code: 'A' } });
      expect(list[2]).toMatchObject({ waitingMinutes: null });
      expect(JSON.stringify(res.body)).not.toMatch(/"phone"|62812/);
    });

    it('menghitung order hari ini milik driver (menurut tanggal setempat), bukan milik driver lain', async () => {
      const admin = await createAdminOnShift(app, prisma);
      const zone = await createZone(prisma);
      const mine = await createDriver(prisma, { accountStatus: 'ACTIVE', telegramUserId: 1n });
      const other = await createDriver(prisma, { accountStatus: 'ACTIVE', telegramUserId: 2n });
      const customer = await prisma.customer.create({ data: { phone: '6281200000001' } });
      const now = new Date();
      const base = {
        service: 'OJEK' as const,
        customerId: customer.id,
        pickupText: 'A',
        dropText: 'B',
        pickupZoneId: zone.id,
        distanceMeters: 1000,
        fare: 5000,
        isOutOfZone: false,
        createdById: admin.user.id,
      };
      const key = localDateKey(now, await timezone());
      await prisma.order.createMany({
        data: [
          { ...base, code: `${key}-001`, dateKey: key, dailyNumber: 1, driverId: mine.id },
          { ...base, code: `${key}-002`, dateKey: key, dailyNumber: 2, driverId: mine.id },
          { ...base, code: `${key}-003`, dateKey: key, dailyNumber: 3, driverId: other.id },
          { ...base, code: '200101-001', dateKey: '200101', dailyNumber: 1, driverId: mine.id },
        ],
      });

      const res = await api()
        .get('/api/v1/drivers/live')
        .set('Authorization', admin.auth)
        .expect(200);

      const counts = Object.fromEntries(
        (res.body as { data: { id: string; todayOrders: number }[] }).data.map((d) => [
          d.id,
          d.todayOrders,
        ]),
      );
      expect(counts[mine.id]).toBe(2);
      expect(counts[other.id]).toBe(1);
    });
  });
});
