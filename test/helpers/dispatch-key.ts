import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import request from 'supertest';
import {
  ELEVATION_SCOPE,
  elevationSecret,
  keyFingerprint,
} from '../../src/modules/auth/elevation-token';
import { PrismaService } from '../../src/prisma/prisma.service';
import { httpServer } from './create-test-app';
import { TEST_PASSWORD, createAdminOnShift, createUserAndLogin } from './factories';

/** PIN uji yang lolos aturan kekuatan (bukan urutan atau pola berulang). */
export const PIN = '483920';
export const OTHER_PIN = '729104';

export interface KeyUser {
  user: User;
  auth: string;
}

const api = (app: INestApplication): ReturnType<typeof request> => request(httpServer(app));

export const putOwnPin = (
  app: INestApplication,
  auth: string,
  newPin: string,
  password = TEST_PASSWORD,
): request.Test =>
  api(app).put('/api/v1/auth/dispatch-key').set('Authorization', auth).send({ password, newPin });

export const elevate = (app: INestApplication, auth: string, pin: string): request.Test =>
  api(app).post('/api/v1/auth/elevate').set('Authorization', auth).send({ pin });

/** Memanggil aksi probe yang butuh elevation, dengan header token bila diberikan. */
export function elevatedAction(
  app: INestApplication,
  auth: string,
  token?: string,
  body: object = { reason: 'uji' },
): request.Test {
  const call = api(app).post('/api/v1/probe-elevated').set('Authorization', auth);
  if (token !== undefined) call.set('X-Elevation-Token', token);
  return call.send(body);
}

/** ADMIN berizin dispatch manual yang sedang bertugas dan sudah punya PIN. */
export async function createKeyAdmin(
  app: INestApplication,
  prisma: PrismaService,
): Promise<KeyUser> {
  const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });
  await putOwnPin(app, admin.auth, PIN).expect(200);
  return { user: admin.user, auth: admin.auth };
}

/** OWNER yang sudah punya PIN. */
export async function createKeyOwner(
  app: INestApplication,
  prisma: PrismaService,
): Promise<KeyUser> {
  const owner = await createUserAndLogin(app, prisma, { role: 'OWNER' });
  await putOwnPin(app, owner.auth, PIN).expect(200);
  return { user: owner.user, auth: owner.auth };
}

export async function elevationTokenOf(
  app: INestApplication,
  who: KeyUser,
  pin = PIN,
): Promise<string> {
  const res = await elevate(app, who.auth, pin).expect(200);
  return (res.body as { data: { elevationToken: string } }).data.elevationToken;
}

/** Menandatangani token elevation sendiri (untuk menguji token kedaluwarsa, palsu, atau salah scope). */
export async function signElevation(
  app: INestApplication,
  prisma: PrismaService,
  userId: string,
  overrides: {
    scope?: string;
    expiresIn?: number;
    secret?: string;
    kf?: string;
    algorithm?: 'HS256' | 'HS512';
  } = {},
): Promise<string> {
  const config = app.get<ConfigService>(ConfigService);
  const secret =
    overrides.secret ??
    elevationSecret(config.getOrThrow('JWT_ACCESS_SECRET'), config.get('JWT_ELEVATION_SECRET'));
  const row = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { dispatchKeyHash: true },
  });
  return new JwtService({ secret }).signAsync(
    {
      scope: overrides.scope ?? ELEVATION_SCOPE,
      kf: overrides.kf ?? keyFingerprint(row.dispatchKeyHash ?? 'x'),
      jti: 'uji-jti',
    },
    {
      algorithm: overrides.algorithm ?? 'HS256',
      subject: userId,
      expiresIn: overrides.expiresIn ?? 600,
    },
  );
}
