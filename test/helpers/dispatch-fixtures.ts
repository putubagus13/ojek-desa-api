import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { httpServer } from './create-test-app';
import { createDriver, createUserAndLogin, createZone } from './factories';
import { PIN, elevate, putOwnPin } from './dispatch-key';
import { OrderFixture, createOrderViaApi, setupOrderFixture } from './order-fixtures';

export interface DispatchFixture {
  fx: OrderFixture;
  orderId: string;
  /** Zona jemput order (A), tetangganya (B), dan zona yang jauh (C). */
  zones: { A: string; B: string; C: string };
}

/** Admin bertugas, order CONFIRMED di zona A, serta zona B (tetangga A) dan C (jauh). */
export async function setupDispatch(
  app: INestApplication,
  prisma: PrismaService,
  orderExtra: object = {},
): Promise<DispatchFixture> {
  const fx = await setupOrderFixture(app, prisma);
  const b = await createZone(prisma, 'B');
  const c = await createZone(prisma, 'C');
  await prisma.zoneNeighbor.createMany({
    data: [
      { zoneId: fx.zoneId, neighborId: b.id },
      { zoneId: b.id, neighborId: fx.zoneId },
    ],
  });
  const order = await createOrderViaApi(app, fx, orderExtra);
  await request(httpServer(app))
    .post(`/api/v1/orders/${order.id}/confirm`)
    .set('Authorization', fx.auth)
    .expect(200);
  return { fx, orderId: order.id, zones: { A: fx.zoneId, B: b.id, C: c.id } };
}

let telegramSequence = 0;

/** Driver ACTIVE yang READY di `zoneId` sejak `waitingMinutes` menit lalu, dengan akun Telegram unik. */
export function readyDriver(
  prisma: PrismaService,
  zoneId: string,
  options: { name?: string; waitingMinutes?: number } = {},
): Promise<Driver> {
  telegramSequence += 1;
  return createDriver(prisma, {
    ...(options.name ? { name: options.name } : {}),
    accountStatus: 'ACTIVE',
    workStatus: 'READY',
    telegramUserId: BigInt(9_000 + telegramSequence),
    zoneId,
    readySince: new Date(Date.now() - (options.waitingMinutes ?? 5) * 60_000),
  });
}

export function dispatchOrder(app: INestApplication, auth: string, orderId: string): request.Test {
  return request(httpServer(app))
    .post(`/api/v1/orders/${orderId}/dispatch`)
    .set('Authorization', auth)
    .send({ mode: 'AUTO' });
}

/** Mengubah pengaturan lewat API (sebagai OWNER baru). */
export async function setSettings(
  app: INestApplication,
  prisma: PrismaService,
  values: Record<string, unknown>,
): Promise<void> {
  const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
  await request(httpServer(app))
    .put('/api/v1/settings')
    .set('Authorization', owner.auth)
    .send({ values })
    .expect(200);
}

/** Fixture dispatch dengan ronde pertama sudah dibuka lewat API; mengembalikan id ronde. */
export async function openRoundFor(
  app: INestApplication,
  prisma: PrismaService,
  orderExtra: object = {},
): Promise<{ fix: DispatchFixture; roundId: string }> {
  const fix = await setupDispatch(app, prisma, orderExtra);
  await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
  const round = await prisma.dispatchRound.findFirstOrThrow({ where: { orderId: fix.orderId } });
  return { fix, roundId: round.id };
}

export interface ManualFixture {
  fix: DispatchFixture;
  /** ADMIN yang bertugas, kini berizin dispatch manual dengan PIN. */
  admin: { id: string; auth: string; token: string };
}

/**
 * Fixture dispatch dengan admin yang bertugas diberi izin dispatch manual, PIN, dan elevation token siap pakai.
 * Dipanggil sebelum `dispatchOrder` bila ronde otomatis ingin dibuka lebih dulu.
 */
export async function setupManual(
  app: INestApplication,
  prisma: PrismaService,
  orderExtra: object = {},
): Promise<ManualFixture> {
  const fix = await setupDispatch(app, prisma, orderExtra);
  await prisma.user.update({ where: { id: fix.fx.adminId }, data: { canManualDispatch: true } });
  await putOwnPin(app, fix.fx.auth, PIN).expect(200);
  const res = await elevate(app, fix.fx.auth, PIN).expect(200);
  const token = (res.body as { data: { elevationToken: string } }).data.elevationToken;
  return { fix, admin: { id: fix.fx.adminId, auth: fix.fx.auth, token } };
}

/** Memanggil endpoint dispatch manual dengan elevation token (kosongkan `token` untuk menguji penolakan). */
export function manualCall(
  app: INestApplication,
  who: { auth: string; token?: string },
  orderId: string,
  action: 'assign' | 'take-over' | 'reassign' | 'status',
  body: object,
): request.Test {
  const call = request(httpServer(app))
    .post(`/api/v1/orders/${orderId}/${action}`)
    .set('Authorization', who.auth);
  if (who.token) call.set('X-Elevation-Token', who.token);
  return call.send(body);
}
