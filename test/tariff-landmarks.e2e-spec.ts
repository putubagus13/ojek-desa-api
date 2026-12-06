import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createLandmarks, createUserAndLogin } from './helpers/factories';
import { OsrmMock, mockOsrm } from './helpers/osrm-mock';

interface QuoteBody {
  data: {
    fare: number;
    distanceMeters: number;
    distanceSource: 'LANDMARKS' | 'MANUAL';
    isOutOfZone: boolean;
    route: { pickup: { id: string; name: string }; drop: { id: string; name: string } } | null;
    talangan: { fee: number; limit: number } | null;
  };
}

describe('Quote tarif berbasis patokan (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let osrm: OsrmMock | undefined;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  afterEach(() => {
    osrm?.restore();
    osrm = undefined;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const quote = (auth: string, body: object): request.Test =>
    api().post('/api/v1/tariff/quote').set('Authorization', auth).send(body);

  /** Tiga patokan dengan jarak yang diketahui: a→b 5.000, b→a 5.200, a→c 15.000. */
  async function setup(): Promise<{ auth: string; a: string; b: string; c: string }> {
    const { auth } = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
    const [a, b, c] = (await createLandmarks(prisma, 3)).map((landmark) => landmark.id) as [
      string,
      string,
      string,
    ];
    await prisma.landmarkDistance.createMany({
      data: [
        { fromId: a, toId: b, meters: 5_000 },
        { fromId: b, toId: a, meters: 5_200 },
        { fromId: a, toId: c, meters: 15_000 },
      ],
    });
    return { auth, a, b, c };
  }

  it('memakai jarak tersimpan dari patokan jemput ke tujuan, lengkap dengan nama rute', async () => {
    const { auth, a, b } = await setup();

    const res = await quote(auth, {
      service: 'OJEK',
      pickupLandmarkId: a,
      dropLandmarkId: b,
    }).expect(200);

    const { data } = res.body as QuoteBody;
    expect(data).toMatchObject({
      fare: 15_000,
      distanceMeters: 5_000,
      distanceSource: 'LANDMARKS',
      isOutOfZone: false,
    });
    expect(data.route).toEqual({
      pickup: { id: a, name: 'Patokan 1' },
      drop: { id: b, name: 'Patokan 2' },
    });
  });

  it('arah menentukan: B→A memakai jarak B→A (jalan satu arah)', async () => {
    const { auth, a, b } = await setup();

    const res = await quote(auth, {
      service: 'OJEK',
      pickupLandmarkId: b,
      dropLandmarkId: a,
    }).expect(200);

    expect((res.body as QuoteBody).data).toMatchObject({ distanceMeters: 5_200, fare: 17_500 });
  });

  it('jarak di atas batas zona ditandai luar zona', async () => {
    const { auth, a, c } = await setup();

    const res = await quote(auth, {
      service: 'ANTAR',
      pickupLandmarkId: a,
      dropLandmarkId: c,
    }).expect(200);

    expect((res.body as QuoteBody).data).toMatchObject({ fare: 56_500, isOutOfZone: true });
  });

  it('jemput dan tujuan di patokan yang sama berjarak 0 → tarif minimum, tanpa perlu data jarak', async () => {
    const { auth, b } = await setup();

    const res = await quote(auth, {
      service: 'OJEK',
      pickupLandmarkId: b,
      dropLandmarkId: b,
    }).expect(200);

    expect((res.body as QuoteBody).data).toMatchObject({ distanceMeters: 0, fare: 10_000 });
  });

  it('layanan TITIP dengan patokan tetap menyertakan talangan', async () => {
    const { auth, a, b } = await setup();

    const res = await quote(auth, {
      service: 'TITIP',
      pickupLandmarkId: a,
      dropLandmarkId: b,
    }).expect(200);

    expect((res.body as QuoteBody).data.talangan).toEqual({ fee: 2_000, limit: 100_000 });
  });

  it('pasangan yang belum punya jarak → 409 DISTANCE_NOT_AVAILABLE dengan petunjuk dan nama patokan', async () => {
    const { auth, b, c } = await setup();

    const res = await quote(auth, {
      service: 'OJEK',
      pickupLandmarkId: b,
      dropLandmarkId: c,
    }).expect(409);

    const { error } = res.body as ErrorBody;
    expect(error.code).toBe('DISTANCE_NOT_AVAILABLE');
    expect(error.message).toContain('Patokan 2');
    expect(error.message).toContain('Patokan 3');
    expect(error.message).toMatch(/hitung ulang|manual/i);
  });

  it.each(['pickupLandmarkId', 'dropLandmarkId'])(
    '%s tidak ada → 404 LANDMARK_NOT_FOUND',
    async (field) => {
      const { auth, a } = await setup();

      const res = await quote(auth, {
        service: 'OJEK',
        pickupLandmarkId: a,
        dropLandmarkId: a,
        [field]: 'tidak-ada',
      }).expect(404);

      expect((res.body as ErrorBody).error.code).toBe('LANDMARK_NOT_FOUND');
    },
  );

  it('jarak manual untuk titik bebas tetap bisa: sumbernya MANUAL dan rute null', async () => {
    const { auth } = await setup();

    const res = await quote(auth, { service: 'OJEK', distanceMeters: 8_000 }).expect(200);

    expect((res.body as QuoteBody).data).toMatchObject({
      distanceSource: 'MANUAL',
      route: null,
      fare: 22_500,
    });
  });

  describe('kombinasi input yang tidak masuk akal', () => {
    it.each([
      [
        'patokan dan jarak manual sekaligus',
        (a: string, b: string) => ({
          pickupLandmarkId: a,
          dropLandmarkId: b,
          distanceMeters: 1_000,
        }),
      ],
      ['tanpa patokan maupun jarak', () => ({})],
      ['hanya patokan jemput', (a: string) => ({ pickupLandmarkId: a })],
      ['hanya patokan tujuan', (a: string) => ({ dropLandmarkId: a })],
      ['jemput + jarak manual', (a: string) => ({ pickupLandmarkId: a, distanceMeters: 1_000 })],
    ])('menolak %s → 400 VALIDATION_ERROR', async (_label, build) => {
      const { auth, a, b } = await setup();

      const res = await quote(auth, { service: 'OJEK', ...build(a, b) }).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('terhubung dengan data master', () => {
    it('koreksi manual jarak langsung memengaruhi quote', async () => {
      const { auth, a, b } = await setup();
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });

      await api()
        .patch('/api/v1/landmark-distances')
        .set('Authorization', owner.auth)
        .send({ fromId: a, toId: b, meters: 2_000, bothDirections: false })
        .expect(200);

      const res = await quote(auth, {
        service: 'OJEK',
        pickupLandmarkId: a,
        dropLandmarkId: b,
      }).expect(200);
      expect((res.body as QuoteBody).data).toMatchObject({ distanceMeters: 2_000, fare: 10_000 });
    });

    it('alur utuh: hitung ulang lewat routing, lalu quote memakai jarak hasilnya', async () => {
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      const [a, b] = (await createLandmarks(prisma, 2)).map((landmark) => landmark.id) as [
        string,
        string,
      ];
      osrm = mockOsrm();
      await api()
        .post('/api/v1/landmarks/distances/recompute')
        .set('Authorization', owner.auth)
        .expect(200);
      const stored = await prisma.landmarkDistance.findUniqueOrThrow({
        where: { fromId_toId: { fromId: a, toId: b } },
      });

      const res = await quote(owner.auth, {
        service: 'OJEK',
        pickupLandmarkId: a,
        dropLandmarkId: b,
      }).expect(200);

      expect((res.body as QuoteBody).data).toMatchObject({
        distanceMeters: stored.meters,
        distanceSource: 'LANDMARKS',
      });
    });

    it('memindahkan patokan membuat jarak otomatisnya hilang, sehingga quote meminta hitung ulang', async () => {
      const { auth, a, b } = await setup();
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      await quote(auth, { service: 'OJEK', pickupLandmarkId: a, dropLandmarkId: b }).expect(200);

      await api()
        .patch(`/api/v1/landmarks/${a}`)
        .set('Authorization', owner.auth)
        .send({ lat: -8.99 })
        .expect(200);

      const res = await quote(auth, {
        service: 'OJEK',
        pickupLandmarkId: a,
        dropLandmarkId: b,
      }).expect(409);
      expect((res.body as ErrorBody).error.code).toBe('DISTANCE_NOT_AVAILABLE');
    });
  });
});
