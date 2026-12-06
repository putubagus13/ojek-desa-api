import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createLandmarks, createUserAndLogin } from './helpers/factories';
import {
  OsrmFailure,
  OsrmMock,
  mockOsrm,
  mockOsrmFailure,
  parseCoordinates,
  syntheticMatrix,
} from './helpers/osrm-mock';

interface RecomputeBody {
  data: {
    computed: number;
    skippedManual: number;
    unreachable: { fromId: string; toId: string }[];
  };
}

describe('Hitung ulang jarak (e2e)', () => {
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
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const recompute = (auth: string): request.Test =>
    api().post('/api/v1/landmarks/distances/recompute').set('Authorization', auth);
  const rows = (): Promise<{ fromId: string; toId: string; meters: number; isManual: boolean }[]> =>
    prisma.landmarkDistance.findMany({
      select: { fromId: true, toId: true, meters: true, isManual: true },
      orderBy: [{ fromId: 'asc' }, { toId: 'asc' }],
    });

  it('menghitung semua pasangan berarah lewat satu permintaan ke layanan routing', async () => {
    const auth = await owner();
    const landmarks = await createLandmarks(prisma, 3);
    osrm = mockOsrm();

    const res = await recompute(auth).expect(200);

    expect((res.body as RecomputeBody).data).toEqual({
      computed: 6,
      skippedManual: 0,
      unreachable: [],
    });
    const stored = await rows();
    expect(stored).toHaveLength(6);
    expect(stored.every((row) => !row.isManual && row.meters > 0)).toBe(true);
    expect(osrm.calls).toHaveLength(1);
    expect(landmarks).toHaveLength(3);
  });

  it('meminta OSRM dengan koordinat urutan lng,lat dan annotations=distance', async () => {
    const auth = await owner();
    const landmarks = await createLandmarks(prisma, 2);
    osrm = mockOsrm();

    await recompute(auth).expect(200);

    const [url] = osrm.calls;
    expect(url).toContain('/table/v1/driving/');
    expect(url).toContain('annotations=distance');
    const sent = parseCoordinates(url ?? '');
    for (const landmark of landmarks) {
      expect(sent).toContainEqual({ lng: landmark.lng, lat: landmark.lat });
    }
  });

  it('jarak berarah: A→B dan B→A boleh berbeda (jalan satu arah)', async () => {
    const auth = await owner();
    await createLandmarks(prisma, 2);
    osrm = mockOsrm();

    await recompute(auth).expect(200);

    const [first, second] = await rows();
    expect(Math.abs((first?.meters ?? 0) - (second?.meters ?? 0))).toBe(40);
  });

  it('menghitung ulang itu idempoten, dan mengikuti perubahan data jalan', async () => {
    const auth = await owner();
    await createLandmarks(prisma, 3);
    osrm = mockOsrm();
    await recompute(auth).expect(200);
    const first = await rows();

    await recompute(auth).expect(200);
    expect(await rows()).toEqual(first); // pasangan dan nilai sama; `updatedAt` tidak ikut diperiksa

    osrm.restore();
    osrm = mockOsrm((points) =>
      syntheticMatrix(points).map((r) => r.map((m) => (m === null || m === 0 ? m : m + 1_000))),
    );
    await recompute(auth).expect(200);
    expect((await rows()).every((row, i) => row.meters === (first[i]?.meters ?? 0) + 1_000)).toBe(
      true,
    );
  });

  it('jarak yang dikoreksi manual tidak tertimpa, pasangan lain tetap diperbarui', async () => {
    const auth = await owner();
    const [a, b] = await createLandmarks(prisma, 3);
    osrm = mockOsrm();
    await api()
      .patch('/api/v1/landmark-distances')
      .set('Authorization', auth)
      .send({ fromId: a?.id, toId: b?.id, meters: 1_234 })
      .expect(200);

    const res = await recompute(auth).expect(200);

    expect((res.body as RecomputeBody).data).toEqual({
      computed: 4,
      skippedManual: 2,
      unreachable: [],
    });
    const manual = (await rows()).filter((row) => row.isManual);
    expect(manual.map((row) => row.meters)).toEqual([1_234, 1_234]);
  });

  it('pasangan tidak terjangkau dilaporkan; baris otomatis lamanya untuk pasangan itu dihapus', async () => {
    const auth = await owner();
    await createLandmarks(prisma, 3);
    osrm = mockOsrm();
    await recompute(auth).expect(200);
    osrm.restore();
    osrm = mockOsrm((points) =>
      syntheticMatrix(points).map((r, i) => r.map((m, j) => (i === 0 && j === 1 ? null : m))),
    );

    const res = await recompute(auth).expect(200);

    const { data } = res.body as RecomputeBody;
    expect(data.computed).toBe(5);
    expect(data.unreachable).toHaveLength(1);
    expect(await prisma.landmarkDistance.count()).toBe(5);
  });

  it.each([0, 1])(
    'dengan %i patokan tidak ada yang dihitung dan layanan tidak dipanggil',
    async (count) => {
      const auth = await owner();
      await createLandmarks(prisma, count);
      osrm = mockOsrm();

      const res = await recompute(auth).expect(200);

      expect((res.body as RecomputeBody).data).toEqual({
        computed: 0,
        skippedManual: 0,
        unreachable: [],
      });
      expect(osrm.calls).toHaveLength(0);
    },
  );

  it('lebih dari 100 patokan → 400 TOO_MANY_LANDMARKS tanpa memanggil layanan', async () => {
    const auth = await owner();
    const zone = await prisma.zone.create({ data: { code: 'Z', name: 'Z' } });
    await prisma.landmark.createMany({
      data: Array.from({ length: 101 }, (_, i) => ({
        name: `P${i}`,
        lat: -8 - i * 0.001,
        lng: 115 + i * 0.001,
        zoneId: zone.id,
      })),
    });
    osrm = mockOsrm();

    const res = await recompute(auth).expect(400);

    expect((res.body as ErrorBody).error.code).toBe('TOO_MANY_LANDMARKS');
    expect(osrm.calls).toHaveLength(0);
  });

  describe('layanan routing bermasalah', () => {
    it.each<OsrmFailure>(['http-500', 'network', 'timeout', 'bad-json', 'bad-code', 'wrong-size'])(
      '%s → 502 ROUTING_UNAVAILABLE, pesan umum, dan jarak yang ada tidak berubah',
      async (kind) => {
        const auth = await owner();
        const [a, b] = await createLandmarks(prisma, 2);
        await prisma.landmarkDistance.createMany({
          data: [
            { fromId: a?.id ?? '', toId: b?.id ?? '', meters: 999, isManual: false },
            { fromId: b?.id ?? '', toId: a?.id ?? '', meters: 888, isManual: true },
          ],
        });
        osrm = mockOsrmFailure(kind);

        const res = await recompute(auth).expect(502);

        const { error } = res.body as ErrorBody;
        expect(error.code).toBe('ROUTING_UNAVAILABLE');
        expect(JSON.stringify(res.body)).not.toMatch(/fetch failed|osrm|http|Timeout|\.com|\.org/i);
        expect((await rows()).map((row) => row.meters).sort()).toEqual([888, 999]);
      },
    );

    it('patokan berubah saat jarak sedang dihitung → 409 LANDMARKS_CHANGED dan hasil basi tidak disimpan', async () => {
      const auth = await owner();
      const [a] = await createLandmarks(prisma, 3);
      const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        await prisma.landmark.update({ where: { id: a?.id ?? '' }, data: { lat: -8.9 } });
        const distances = syntheticMatrix(parseCoordinates(typeof input === 'string' ? input : ''));
        return new Response(JSON.stringify({ code: 'Ok', distances }), { status: 200 });
      });

      const res = await recompute(auth).expect(409);
      spy.mockRestore();

      expect((res.body as ErrorBody).error.code).toBe('LANDMARKS_CHANGED');
      expect(await prisma.landmarkDistance.count()).toBe(0);
    });
  });

  it('dua hitung ulang bersamaan sama-sama berhasil dan hasil akhirnya konsisten', async () => {
    const auth = await owner();
    await createLandmarks(prisma, 3);
    osrm = mockOsrm();

    const results = await Promise.all([recompute(auth), recompute(auth)]);

    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.landmarkDistance.count()).toBe(6);
  });

  it('tercatat di audit log; ADMIN dan COORDINATOR ditolak; tanpa login 401', async () => {
    const auth = await owner();
    await createLandmarks(prisma, 2);
    osrm = mockOsrm();

    await recompute(auth).expect(200);
    for (const role of [Role.ADMIN, Role.COORDINATOR]) {
      const other = await createUserAndLogin(app, prisma, { role });
      await recompute(other.auth).expect(403);
    }
    await api().post('/api/v1/landmarks/distances/recompute').expect(401);

    expect(await prisma.auditLog.count({ where: { action: 'landmark.distances_recompute' } })).toBe(
      1,
    );
    expect(osrm.calls).toHaveLength(1);
  });
});
