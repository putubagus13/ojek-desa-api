import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

describe('Dispatch manual: kandidat driver (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;

  describe('GET /orders/:id/candidates', () => {
    it('terurut dengan algoritma yang sama: zona sama → tetangga → jauh; memuat data untuk memilih; tanpa elevation', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const far = await readyDriver(prisma, fix.zones.C, { name: 'Jauh', waitingMinutes: 90 });
      const near = await readyDriver(prisma, fix.zones.B, { name: 'Tetangga', waitingMinutes: 30 });
      const local = await readyDriver(prisma, fix.zones.A, { name: 'Lokal', waitingMinutes: 5 });

      const res = await request(httpServer(app))
        .get(`/api/v1/orders/${fix.orderId}/candidates`)
        .set('Authorization', admin.auth)
        .expect(200);

      const data = (
        res.body as {
          data: {
            candidates: {
              rank: number;
              driverId: string;
              zoneDistance: number;
              zone: { code: string };
              waitingMinutes: number;
              ordersToday: number;
            }[];
            readyCount: number;
            autoEligible: boolean;
          };
        }
      ).data;
      expect(data.candidates.map((c) => [c.rank, c.driverId, c.zoneDistance])).toEqual([
        [1, local.id, 0],
        [2, near.id, 1],
        [3, far.id, 2],
      ]);
      expect(data.candidates[0]).toMatchObject({
        zone: { code: 'A' },
        waitingMinutes: 5,
        ordersToday: 0,
      });
      expect(data).toMatchObject({ readyCount: 3, autoEligible: true });
    });

    it('order luar zona dengan driver READY kurang: autoEligible false (informasi saja)', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      await prisma.order.update({ where: { id: fix.orderId }, data: { isOutOfZone: true } });
      await readyDriver(prisma, fix.zones.A);

      const res = await request(httpServer(app))
        .get(`/api/v1/orders/${fix.orderId}/candidates`)
        .set('Authorization', admin.auth)
        .expect(200);

      expect(
        (res.body as { data: { autoEligible: boolean; isOutOfZone: boolean } }).data,
      ).toMatchObject({ isOutOfZone: true, autoEligible: false });
    });

    it('order tidak ada → 404; COORDINATOR → 403; tanpa login → 401', async () => {
      const { fix, admin } = await setupManual(app, prisma);
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const get = (id: string, auth?: string): request.Test => {
        const call = request(httpServer(app)).get(`/api/v1/orders/${id}/candidates`);
        return auth ? call.set('Authorization', auth) : call;
      };

      expect(codeOf(await get('tidak-ada', admin.auth).expect(404))).toBe('ORDER_NOT_FOUND');
      await get(fix.orderId, coordinator.auth).expect(403);
      await get(fix.orderId).expect(401);
    });
  });
});
