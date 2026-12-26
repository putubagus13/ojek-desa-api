import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { RoutingService } from '../src/modules/routing/routing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createLandmarks, createUserAndLogin } from './helpers/factories';
import { MapsGatewayMock, MapsGatewayOptions, mockMapsGateway } from './helpers/maps-mock';

type Point = { lat: number; lng: number };

const A: Point = { lat: -5.230958, lng: 105.820786 };
const B: Point = { lat: -5.236, lng: 105.825 };
const FULL = 'https://maps.google.com/?q=-5.230958,105.820786&entry=gps';
const SHORT = 'https://maps.app.goo.gl/AbC123';
const KARANG_ANYAR = {
  name: 'Jalan Raya Karang Anyar',
  city: 'Karang Anyar',
  county: 'Lampung Timur',
};

/** `RoutingService` palsu: env `ROUTING_*` divalidasi saat import, jadi provider diganti lewat DI. */
const routing = {
  gateway: 'https://maps.example' as string | null,
  matrix: [
    [0, 1108],
    [1108, 0],
  ] as (number | null)[][],
  matrixCalls: [] as Point[][],
};
const fakeRouting = {
  gatewayUrl: (): string | null => routing.gateway,
  distanceMatrix: (points: Point[]): Promise<(number | null)[][]> => {
    routing.matrixCalls.push(points);
    return Promise.resolve(routing.matrix);
  },
};

describe('Link peta dan jarak rute (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let gateway: MapsGatewayMock | undefined;
  useE2eApp(
    (context) => {
      app = context.app;
      prisma = context.prisma;
    },
    { customize: (builder) => builder.overrideProvider(RoutingService).useValue(fakeRouting) },
  );

  beforeEach(() => {
    routing.gateway = 'https://maps.example';
    routing.matrix = [
      [0, 1108],
      [1108, 0],
    ];
    routing.matrixCalls = [];
  });

  afterEach(() => {
    gateway?.restore();
    gateway = undefined;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const login = async (role: Role = Role.OWNER): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: role.toLowerCase(), role })).auth;
  const mockGateway = (options: MapsGatewayOptions = {}): MapsGatewayMock => {
    gateway = mockMapsGateway(options);
    return gateway;
  };
  const resolve = (auth: string, body: unknown): request.Test =>
    api()
      .post('/api/v1/map-links/resolve')
      .set('Authorization', auth)
      .send(body as object);
  const distance = (auth: string, body: unknown): request.Test =>
    api()
      .post('/api/v1/route-distances')
      .set('Authorization', auth)
      .send(body as object);

  describe('POST /map-links/resolve', () => {
    it('link WhatsApp penuh: koordinat dari link dan alamat dari gateway (parameter lon)', async () => {
      const mock = mockGateway({ geocode: KARANG_ANYAR });

      const response = await resolve(await login(), { url: FULL }).expect(200);

      expect(response.body).toEqual({
        data: {
          ...A,
          text: 'Jalan Raya Karang Anyar, Karang Anyar, Lampung Timur',
        },
      });
      expect(mock.calls).toEqual([
        'https://maps.example/v1/geocode/reverse?lat=-5.230958&lon=105.820786&lang=id&limit=1',
      ]);
    });

    it('link pendek diikuti ke link penuh', async () => {
      mockGateway({ geocode: KARANG_ANYAR, redirects: { [SHORT]: FULL } });

      const response = await resolve(await login(), { url: SHORT }).expect(200);

      expect((response.body as { data: Point }).data).toMatchObject(A);
    });

    it('gateway geocode gagal: text null, koordinat tetap', async () => {
      mockGateway({ geocode: 'fail' });

      const response = await resolve(await login(), { url: FULL }).expect(200);

      expect(response.body).toEqual({ data: { ...A, text: null } });
    });

    it('bukan link peta: 400 MAP_LINK_INVALID', async () => {
      mockGateway();

      const response = await resolve(await login(), { url: 'https://example.com/?q=-5.2,105.8' });

      expect(response.status).toBe(400);
      expect((response.body as ErrorBody).error.code).toBe('MAP_LINK_INVALID');
    });

    it('badan tanpa url ditolak (400)', async () => {
      await resolve(await login(), {}).expect(400);
    });

    it('COORDINATOR ditolak (403 FORBIDDEN_ROLE) dan tanpa token 401', async () => {
      const response = await resolve(await login(Role.COORDINATOR), { url: FULL });

      expect(response.status).toBe(403);
      expect((response.body as ErrorBody).error.code).toBe('FORBIDDEN_ROLE');
      await api().post('/api/v1/map-links/resolve').send({ url: FULL }).expect(401);
    });
  });

  describe('POST /route-distances', () => {
    it('dua titik bebas: jarak dari matriks dua titik [from, to]', async () => {
      const response = await distance(await login(), { from: A, to: B }).expect(200);

      expect(response.body).toEqual({ data: { distanceMeters: 1108 } });
      expect(routing.matrixCalls).toEqual([[A, B]]);
    });

    it('titik bebas dan patokan: memakai koordinat patokan', async () => {
      const [landmark] = await createLandmarks(prisma, 1);

      await distance(await login(), { from: A, to: { landmarkId: landmark?.id } }).expect(200);

      expect(routing.matrixCalls).toEqual([[A, { lat: landmark?.lat, lng: landmark?.lng }]]);
    });

    it('dua patokan: 400 (pakai jarak antar patokan)', async () => {
      const [first, second] = await createLandmarks(prisma, 2);

      await distance(await login(), {
        from: { landmarkId: first?.id },
        to: { landmarkId: second?.id },
      }).expect(400);
    });

    it('patokan tidak ada: 404 LANDMARK_NOT_FOUND', async () => {
      const response = await distance(await login(), { from: A, to: { landmarkId: 'tidak-ada' } });

      expect(response.status).toBe(404);
      expect((response.body as ErrorBody).error.code).toBe('LANDMARK_NOT_FOUND');
    });

    it('koordinat di luar rentang: 400', async () => {
      await distance(await login(), { from: { lat: 100, lng: 105 }, to: B }).expect(400);
    });

    it('pasangan tidak terhubung: 422 ROUTE_UNREACHABLE', async () => {
      routing.matrix = [
        [0, null],
        [null, 0],
      ];

      const response = await distance(await login(), { from: A, to: B });

      expect(response.status).toBe(422);
      expect((response.body as ErrorBody).error.code).toBe('ROUTE_UNREACHABLE');
    });

    it('provider bukan maps: 422 AUTO_DISTANCE_UNAVAILABLE', async () => {
      routing.gateway = null;

      const response = await distance(await login(), { from: A, to: B });

      expect(response.status).toBe(422);
      expect((response.body as ErrorBody).error.code).toBe('AUTO_DISTANCE_UNAVAILABLE');
    });
  });

  it('kedua endpoint tidak menulis audit log (link dan koordinat customer tidak boleh tersimpan)', async () => {
    mockGateway({ geocode: KARANG_ANYAR });
    const auth = await login();
    const before = await prisma.auditLog.count();

    await resolve(auth, { url: FULL }).expect(200);
    await resolve(auth, { url: 'https://example.com/' }).expect(400);
    await distance(auth, { from: A, to: B }).expect(200);

    expect(await prisma.auditLog.count()).toBe(before);
  });
});
