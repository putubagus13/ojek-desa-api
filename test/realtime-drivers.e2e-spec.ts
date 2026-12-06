import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import {
  createAdminOnShift,
  createDriver,
  createUserAndLogin,
  createZone,
} from './helpers/factories';
import { createOrderViaApi, setupOrderFixture } from './helpers/order-fixtures';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';

describe('Realtime driver dan pemisahan room per peran (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  const listeners: Listener[] = [];

  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });
  beforeAll(async () => {
    baseUrl = await listenOnRandomPort(app);
  });
  afterEach(() => {
    listeners.splice(0).forEach((listener) => listener.socket.close());
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const listen = async (token: string): Promise<Listener> => {
    const listener = await connectListener(baseUrl, token);
    listeners.push(listener);
    return listener;
  };
  const isDriverUpdate =
    (id: string) =>
    (event: { name: string; payload: unknown }): boolean =>
      event.name === 'driver.updated' && (event.payload as { driverId?: string }).driverId === id;

  it('COORDINATOR menerima event driver tetapi tidak pernah event order; ADMIN menerima keduanya', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
    const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
    const adminToken = (
      await createUserAndLogin(app, prisma, { username: 'admin2', role: Role.ADMIN })
    ).session.accessToken;
    const asCoordinator = await listen(coordinator.session.accessToken);
    const asAdmin = await listen(adminToken);

    await createOrderViaApi(app, fx);
    const driver = (
      await api()
        .post('/api/v1/drivers')
        .set('Authorization', owner.auth)
        .send({
          name: 'Made',
          phone: '081234567001',
          vehicle: 'Honda Beat',
          plate: 'DK 1234 AB',
        })
        .expect(201)
    ).body as { data: { id: string } };
    await asCoordinator.waitUntil(isDriverUpdate(driver.data.id));
    await asAdmin.waitUntil(isDriverUpdate(driver.data.id));

    expect(asCoordinator.names()).toEqual(['driver.updated']);
    expect(asAdmin.names()).toEqual(['order.created', 'driver.updated']);
  });

  it('suspend driver READY mengirim driver.status_changed (OFF) dan driver.updated tanpa nomor telepon', async () => {
    const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
    const zone = await createZone(prisma);
    const driver = await createDriver(prisma, {
      accountStatus: 'ACTIVE',
      telegramUserId: 1n,
      workStatus: 'READY',
      zoneId: zone.id,
      readySince: new Date(),
    });
    const listener = await listen(owner.session.accessToken);

    await api()
      .post(`/api/v1/drivers/${driver.id}/suspend`)
      .set('Authorization', owner.auth)
      .expect(200);
    await listener.waitForCount(2);

    expect([...listener.names()].sort()).toEqual(['driver.status_changed', 'driver.updated']);
    expect(listener.events.find((e) => e.name === 'driver.status_changed')?.payload).toMatchObject({
      driverId: driver.id,
      workStatus: 'OFF',
      zoneId: null,
      readySince: null,
    });
    expect(JSON.stringify(listener.events)).not.toMatch(/"phone"|62812/);
  });

  it('driver yang sudah ACTIVE lalu diaktifkan lagi tidak mengirim event', async () => {
    const admin = await createAdminOnShift(app, prisma);
    const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
    const driver = await createDriver(prisma, { accountStatus: 'ACTIVE', telegramUserId: 1n });
    const other = await createDriver(prisma, { accountStatus: 'LINKED', telegramUserId: 2n });
    const listener = await listen(admin.session.accessToken);

    await api()
      .post(`/api/v1/drivers/${driver.id}/activate`)
      .set('Authorization', owner.auth)
      .expect(200);
    await api()
      .post(`/api/v1/drivers/${other.id}/activate`)
      .set('Authorization', owner.auth)
      .expect(200);
    await listener.waitUntil(isDriverUpdate(other.id));

    expect(listener.names()).toEqual(['driver.updated']);
  });
});
