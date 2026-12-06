import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import { createOrderViaApi, setupOrderFixture } from './helpers/order-fixtures';

describe('Data master yang sudah dipakai order (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const del = (auth: string, path: string): request.Test =>
    request(httpServer(app)).delete(path).set('Authorization', auth);
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const errorOf = (res: request.Response): ErrorBody['error'] => (res.body as ErrorBody).error;

  it.each([
    ['jemput', 'a'],
    ['tujuan', 'b'],
  ] as const)(
    'patokan yang dipakai order sebagai %s tidak bisa dihapus → 409 LANDMARK_IN_USE',
    async (_label, which) => {
      const fx = await setupOrderFixture(app, prisma);
      await createOrderViaApi(app, fx);

      const res = await del(await owner(), `/api/v1/landmarks/${fx[which]}`).expect(409);

      expect(errorOf(res)).toMatchObject({ code: 'LANDMARK_IN_USE', details: { orderCount: 1 } });
      expect(await prisma.landmark.count({ where: { id: fx[which] } })).toBe(1);
    },
  );

  it('patokan yang belum dipakai order tetap bisa dihapus', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const spare = await prisma.landmark.create({
      data: { name: 'Cadangan', lat: -8.5, lng: 115.3, zoneId: fx.zoneId },
    });

    await del(await owner(), `/api/v1/landmarks/${spare.id}`).expect(200);
  });

  it('zona yang dipakai order dari titik bebas tidak bisa dihapus meski tanpa patokan → 409 ZONE_IN_USE', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const zone = await prisma.zone.create({ data: { code: 'Z', name: 'Zona Z' } });
    await createOrderViaApi(app, fx, {
      pickup: { text: 'Warung', zoneId: zone.id },
      drop: { text: 'Pantai' },
      distanceMeters: 4_000,
    });

    const res = await del(await owner(), `/api/v1/zones/${zone.id}`).expect(409);

    expect(errorOf(res)).toMatchObject({
      code: 'ZONE_IN_USE',
      details: { landmarkCount: 0, orderCount: 1 },
    });
  });

  it('zona kosong yang tidak dipakai order bisa dihapus', async () => {
    await setupOrderFixture(app, prisma);
    const zone = await prisma.zone.create({ data: { code: 'Z', name: 'Zona Z' } });

    await del(await owner(), `/api/v1/zones/${zone.id}`).expect(200);
  });
});
