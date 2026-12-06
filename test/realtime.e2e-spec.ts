import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import {
  OrderBody,
  OrderFixture,
  createOrderViaApi,
  setupOrderFixture,
} from './helpers/order-fixtures';
import {
  Listener,
  connectListener,
  connectRejectedWith,
  eventsUntilProbe,
  listenOnRandomPort,
} from './helpers/realtime-client';

const EXPIRY_TEST_TIMEOUT_MS = 10_000;

describe('Realtime Socket.IO (e2e)', () => {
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

  const listen = async (token: string): Promise<Listener> => {
    const listener = await connectListener(baseUrl, token);
    listeners.push(listener);
    return listener;
  };
  /** Nama event sampai order probe tiba: semua yang seharusnya sudah terkirim ada di dalamnya. */
  const sequence = (fx: OrderFixture, listener: Listener): Promise<string[]> =>
    eventsUntilProbe(listener, () => createOrderViaApi(app, fx));
  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const secret = (): string =>
    app.get<ConfigService>(ConfigService).getOrThrow('JWT_ACCESS_SECRET');
  const signToken = (sub: string, options: object, key = secret()): string =>
    new JwtService({ secret: key }).sign({ sub }, { algorithm: 'HS256', ...options });

  /** Admin bertugas + pendengar yang sudah tersambung + order siap pakai. */
  async function setup(): Promise<{
    auth: string;
    listener: Listener;
    fx: OrderFixture;
  }> {
    const fx = await setupOrderFixture(app, prisma);
    const admin = await prisma.user.findFirstOrThrow({ where: { role: Role.ADMIN } });
    const listener = await listen(signToken(admin.id, { expiresIn: 600 }));
    return { auth: fx.auth, listener, fx };
  }

  describe('autentikasi handshake', () => {
    it.each([
      ['tanpa token', undefined],
      ['token acak', 'bukan-jwt'],
    ])('%s → ditolak UNAUTHORIZED', async (_label, token) => {
      expect(await connectRejectedWith(baseUrl, token)).toBe('UNAUTHORIZED');
    });

    it('token bertanda tangan kunci lain, kedaluwarsa, atau memakai alg none → UNAUTHORIZED', async () => {
      const { user } = await createUserAndLogin(app, prisma, { role: Role.ADMIN });

      expect(
        await connectRejectedWith(baseUrl, signToken(user.id, { expiresIn: 600 }, 'k'.repeat(40))),
      ).toBe('UNAUTHORIZED');
      expect(await connectRejectedWith(baseUrl, signToken(user.id, { expiresIn: -10 }))).toBe(
        'UNAUTHORIZED',
      );
      const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"sub":"${user.id}"}`).toString('base64url')}.`;
      expect(await connectRejectedWith(baseUrl, none)).toBe('UNAUTHORIZED');
    });

    it('user yang sudah dinonaktifkan → UNAUTHORIZED walau token masih berlaku', async () => {
      const { user, session } = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });

      expect(await connectRejectedWith(baseUrl, session.accessToken)).toBe('UNAUTHORIZED');
    });

    it('COORDINATOR tidak berhak mendengarkan order → FORBIDDEN_ROLE', async () => {
      const { session } = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      expect(await connectRejectedWith(baseUrl, session.accessToken)).toBe('FORBIDDEN_ROLE');
    });

    it('OWNER dan ADMIN boleh tersambung', async () => {
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });

      await listen(owner.session.accessToken);
      await listen(admin.session.accessToken);
    });

    it(
      'koneksi diputus saat access token habis dengan pemberitahuan auth.expired',
      async () => {
        const { user } = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
        const listener = await listen(signToken(user.id, { expiresIn: 1 }));

        await new Promise<void>((resolve) => listener.socket.once('disconnect', () => resolve()));

        expect(listener.names()).toContain('auth.expired');
      },
      EXPIRY_TEST_TIMEOUT_MS,
    );
  });

  describe('event order', () => {
    it('order.created membawa kartu order tanpa field detail', async () => {
      const { listener, fx } = await setup();

      const order = await createOrderViaApi(app, fx);
      await listener.waitForCount(1);

      const [event] = listener.events;
      expect(event?.name).toBe('order.created');
      expect(event?.payload).toMatchObject({
        id: order.id,
        code: order.code,
        status: 'NEW',
        alert: null,
      });
      expect(event?.payload).not.toHaveProperty('createdBy');
      expect(event?.payload).not.toHaveProperty('cancelReason');
    });

    it('konfirmasi mengirim order.updated lalu order.status_changed beserta aktornya', async () => {
      const { listener, fx, auth } = await setup();
      const order = await createOrderViaApi(app, fx);
      await api().post(`/api/v1/orders/${order.id}/confirm`).set('Authorization', auth).expect(200);

      expect(await sequence(fx, listener)).toEqual([
        'order.created',
        'order.updated',
        'order.status_changed',
      ]);
      expect(listener.events[1]?.payload).toMatchObject({ status: 'CONFIRMED' });
      expect(listener.events[2]?.payload).toEqual({
        orderId: order.id,
        from: 'NEW',
        to: 'CONFIRMED',
        actor: { id: expect.any(String) as string, name: 'Penguji' },
      });
    });

    it('ubah data tanpa pindah status hanya mengirim order.updated', async () => {
      const { listener, fx, auth } = await setup();
      const order = await createOrderViaApi(app, fx);

      await api()
        .patch(`/api/v1/orders/${order.id}`)
        .set('Authorization', auth)
        .send({ note: 'x' })
        .expect(200);

      expect(await sequence(fx, listener)).toEqual(['order.created', 'order.updated']);
    });

    it('pembatalan mengirim status_changed ke CANCELLED', async () => {
      const { listener, fx, auth } = await setup();
      const order = await createOrderViaApi(app, fx);

      await api()
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set('Authorization', auth)
        .send({ reason: 'uji' })
        .expect(200);

      expect(await sequence(fx, listener)).toHaveLength(3);
      expect(listener.events[2]?.payload).toMatchObject({ from: 'NEW', to: 'CANCELLED' });
    });

    it('permintaan yang gagal tidak mengirim event apa pun', async () => {
      const { listener, fx, auth } = await setup();
      const order = await createOrderViaApi(app, fx);
      await api()
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set('Authorization', auth)
        .send({ reason: 'uji' })
        .expect(200);
      await api().post(`/api/v1/orders/${order.id}/confirm`).set('Authorization', auth).expect(409);
      await api()
        .patch(`/api/v1/orders/${order.id}`)
        .set('Authorization', auth)
        .send({ note: 'x' })
        .expect(409);
      await api()
        .post('/api/v1/orders')
        .set('Authorization', auth)
        .send({ service: 'OJEK' })
        .expect(400);
      // Event dari permintaan gagal, bila ada, akan muncul sebelum probe di dalam urutan ini.
      expect(await sequence(fx, listener)).toEqual([
        'order.created',
        'order.updated',
        'order.status_changed',
      ]);
    });

    it('klien tidak bisa menyiarkan event ke klien lain', async () => {
      const { listener, fx } = await setup();
      const intruder = await listen(
        (await createUserAndLogin(app, prisma, { username: 'penyusup', role: Role.ADMIN })).session
          .accessToken,
      );

      intruder.socket.emit('order.created', { id: 'palsu' });

      expect(await sequence(fx, listener)).toEqual([]);
      expect(listener.events.map((e) => (e.payload as OrderBody['data']).id)).not.toContain(
        'palsu',
      );
    });
  });
});
