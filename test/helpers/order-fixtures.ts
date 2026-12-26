import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { httpServer } from './create-test-app';
import { createAdminOnShift, createRoute } from './factories';

/** Bentuk respons order yang dipakai test. */
export interface OrderBody {
  data: {
    id: string;
    code: string;
    dailyNumber: number;
    status: string;
    service: string;
    fare: number;
    distanceMeters: number;
    isOutOfZone: boolean;
    prepayRequired: boolean;
    prepaidConfirmed: boolean;
    locked: boolean;
    scheduledAt: string | null;
    cancelReason: string | null;
    statusChangedAt: string;
    customer: { id: string; name: string | null; phone: string };
    pickup: {
      landmarkId: string | null;
      text: string;
      zoneId: string;
      lat: number | null;
      lng: number | null;
    };
    drop: { landmarkId: string | null; text: string; lat: number | null; lng: number | null };
  };
}

export interface OrderFixture {
  auth: string;
  /** Id user ADMIN yang sedang bertugas. */
  adminId: string;
  a: string;
  b: string;
  zoneId: string;
}

/** ADMIN yang sedang bertugas plus dua patokan berjarak `meters` satu sama lain. */
export async function setupOrderFixture(
  app: INestApplication,
  prisma: PrismaService,
  meters = 5_000,
): Promise<OrderFixture> {
  const { auth, user } = await createAdminOnShift(app, prisma);
  const { landmarks, zoneId } = await createRoute(prisma, 2, meters);
  return { auth, adminId: user.id, a: landmarks[0]?.id ?? '', b: landmarks[1]?.id ?? '', zoneId };
}

/** Body pembuatan order antar patokan yang valid; `extra` menimpa/menambah field. */
export function orderBody(a: string, b: string, extra: object = {}): object {
  return {
    service: 'OJEK',
    customer: { phone: '0812-3456-7890', name: 'Sari Dewi' },
    pickup: { landmarkId: a },
    drop: { landmarkId: b },
    ...extra,
  };
}

export function postOrder(app: INestApplication, auth: string, body: object): request.Test {
  return request(httpServer(app)).post('/api/v1/orders').set('Authorization', auth).send(body);
}

export async function createOrderViaApi(
  app: INestApplication,
  fixture: OrderFixture,
  extra: object = {},
): Promise<OrderBody['data']> {
  const res = await postOrder(app, fixture.auth, orderBody(fixture.a, fixture.b, extra)).expect(
    201,
  );
  return (res.body as OrderBody).data;
}
