import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  Driver,
  DriverAccountStatus,
  DriverWorkStatus,
  OrderStatus,
  Prisma,
  Role,
  User,
} from '@prisma/client';
import request from 'supertest';
import { hashPassword } from '../../src/modules/auth/password-hash';
import { PrismaService } from '../../src/prisma/prisma.service';
import { httpServer } from './create-test-app';

export const TEST_PASSWORD = 'Sandi-Uji-12345';

interface UserOverrides {
  username?: string;
  name?: string;
  role?: Role;
  password?: string;
  isActive?: boolean;
  canManualDispatch?: boolean;
}

export async function createUser(
  prisma: PrismaService,
  overrides: UserOverrides = {},
): Promise<User> {
  const { password = TEST_PASSWORD, ...rest } = overrides;
  return prisma.user.create({
    data: {
      username: `user-${randomUUID().slice(0, 8)}`,
      name: 'Penguji',
      role: Role.ADMIN,
      ...rest,
      passwordHash: await hashPassword(password),
    },
  });
}

export interface Session {
  accessToken: string;
  /** Nilai header `Cookie` berisi refresh token, mis. `refresh_token=abc`. */
  cookie: string;
  setCookie: string[];
  body: { data: { accessToken: string; expiresIn: number; user: Record<string, unknown> } };
}

/** Mengambil pasangan `nama=nilai` refresh token dari header Set-Cookie. */
export function refreshCookieFrom(setCookie: string[] | undefined): string {
  const line = setCookie?.find((value) => value.startsWith('refresh_token='));
  if (!line) throw new Error('Respons tidak menyetel cookie refresh_token');
  return line.split(';')[0] ?? '';
}

export async function loginAs(
  app: INestApplication,
  username: string,
  password = TEST_PASSWORD,
): Promise<Session> {
  const res = await request(httpServer(app))
    .post('/api/v1/auth/login')
    .send({ username, password })
    .expect(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const body = res.body as Session['body'];
  return {
    accessToken: body.data.accessToken,
    cookie: refreshCookieFrom(setCookie),
    setCookie,
    body,
  };
}

export const bearer = (session: Pick<Session, 'accessToken'>): string =>
  `Bearer ${session.accessToken}`;

/** Membuat user lalu login; mengembalikan user, sesi, dan header Authorization siap pakai. */
export async function createUserAndLogin(
  app: INestApplication,
  prisma: PrismaService,
  overrides: UserOverrides = {},
): Promise<{ user: User; session: Session; auth: string }> {
  const user = await createUser(prisma, overrides);
  const session = await loginAs(app, user.username, overrides.password);
  return { user, session, auth: bearer(session) };
}

/** Membuat satu zona berisi `count` patokan yang berjarak beberapa ratus meter satu sama lain. */
export async function createLandmarks(
  prisma: PrismaService,
  count: number,
  zoneCode = 'A',
): Promise<{ id: string; name: string; lat: number; lng: number }[]> {
  const zone = await prisma.zone.upsert({
    where: { code: zoneCode },
    create: { code: zoneCode, name: `Zona ${zoneCode}` },
    update: {},
  });
  const created: { id: string; name: string; lat: number; lng: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    created.push(
      await prisma.landmark.create({
        data: {
          name: `Patokan ${i + 1}`,
          lat: -8.4 - i * 0.01,
          lng: 115.18 + i * 0.01,
          zoneId: zone.id,
        },
        select: { id: true, name: true, lat: true, lng: true },
      }),
    );
  }
  return created;
}

/** ADMIN yang sudah login dan memulai shift, siap membuat order. */
export async function createAdminOnShift(
  app: INestApplication,
  prisma: PrismaService,
  overrides: UserOverrides = {},
): Promise<{ user: User; session: Session; auth: string }> {
  const created = await createUserAndLogin(app, prisma, { role: Role.ADMIN, ...overrides });
  await request(httpServer(app))
    .post('/api/v1/shifts/start')
    .set('Authorization', created.auth)
    .expect(201);
  return created;
}

/** Zona berisi `count` patokan, dengan jarak berarah antar semuanya (default 5.000 m ke arah mana pun). */
export async function createRoute(
  prisma: PrismaService,
  count = 2,
  meters = 5_000,
): Promise<{ landmarks: { id: string; name: string }[]; zoneId: string }> {
  const landmarks = await createLandmarks(prisma, count);
  const zoneId = (
    await prisma.landmark.findUniqueOrThrow({ where: { id: landmarks[0]?.id ?? '' } })
  ).zoneId;
  const data = landmarks.flatMap((from) =>
    landmarks
      .filter((to) => to.id !== from.id)
      .map((to) => ({ fromId: from.id, toId: to.id, meters })),
  );
  await prisma.landmarkDistance.createMany({ data });
  return { landmarks, zoneId };
}

let driverSequence = 0;

/** Driver langsung di database (tanpa API). Nomor dan plat dibuat unik per pemanggilan. */
export async function createDriver(
  prisma: PrismaService,
  overrides: Partial<Prisma.DriverUncheckedCreateInput> & {
    accountStatus?: DriverAccountStatus;
    workStatus?: DriverWorkStatus;
  } = {},
): Promise<Driver> {
  driverSequence += 1;
  return prisma.driver.create({
    data: {
      name: `Driver ${driverSequence}`,
      phone: `62812000${String(driverSequence).padStart(5, '0')}`,
      vehicle: 'Honda Beat',
      plate: `DK ${1000 + driverSequence} AB`,
      ...overrides,
    },
  });
}

/** Zona dengan kode tertentu (dipakai ulang bila sudah ada). */
export async function createZone(
  prisma: PrismaService,
  code = 'A',
): Promise<{ id: string; code: string }> {
  return prisma.zone.upsert({
    where: { code },
    create: { code, name: `Zona ${code}` },
    update: {},
    select: { id: true, code: true },
  });
}

const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = ['ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP'];

/**
 * Memaksa status order langsung di database (melewati aturan aplikasi) untuk menyiapkan keadaan uji.
 * Status aktif wajib punya driver (CHECK di database), jadi driver BUSY dipasang bila belum ada.
 */
export async function setOrderStatus(
  prisma: PrismaService,
  orderId: string,
  status: OrderStatus,
  statusChangedAt?: Date,
): Promise<void> {
  const current = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { driverId: true },
  });
  let driverId = current.driverId;
  if (!driverId && ACTIVE_ORDER_STATUSES.includes(status)) {
    driverId = (await createDriver(prisma, { accountStatus: 'ACTIVE', workStatus: 'BUSY' })).id;
  }
  await prisma.order.update({
    where: { id: orderId },
    data: { status, driverId, statusChangedAt },
  });
}
