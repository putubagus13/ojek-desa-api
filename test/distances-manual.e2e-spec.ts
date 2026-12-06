import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createLandmarks, createUserAndLogin } from './helpers/factories';

interface DistanceBody {
  data: { fromId: string; toId: string; meters: number; isManual: boolean }[];
}

describe('Jarak: koreksi manual dan pemeliharaan (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const correct = (auth: string, body: object): request.Test =>
    api().patch('/api/v1/landmark-distances').set('Authorization', auth).send(body);
  const seedAuto = async (ids: string[]): Promise<void> => {
    const data = ids.flatMap((from) =>
      ids
        .filter((to) => to !== from)
        .map((to) => ({ fromId: from, toId: to, meters: 1_000, isManual: false })),
    );
    await prisma.landmarkDistance.createMany({ data });
  };

  describe('PATCH /landmark-distances', () => {
    it('koreksi berlaku dua arah secara bawaan dan ditandai manual', async () => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);

      const res = await correct(auth, { fromId: a?.id, toId: b?.id, meters: 4_800 }).expect(200);

      const { data } = res.body as DistanceBody;
      expect(data).toHaveLength(2);
      expect(data.every((row) => row.meters === 4_800 && row.isManual)).toBe(true);
      expect(await prisma.landmarkDistance.count({ where: { isManual: true } })).toBe(2);
    });

    it('bothDirections=false hanya mengubah satu arah', async () => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);

      await correct(auth, {
        fromId: a?.id,
        toId: b?.id,
        meters: 4_800,
        bothDirections: false,
      }).expect(200);

      const stored = await prisma.landmarkDistance.findMany();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ fromId: a?.id, toId: b?.id });
    });

    it('menimpa baris otomatis menjadi manual, dan audit menyimpan nilai sebelumnya', async () => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);
      await seedAuto([a?.id ?? '', b?.id ?? '']);

      await correct(auth, { fromId: a?.id, toId: b?.id, meters: 7_000 }).expect(200);

      const [audit] = await prisma.auditLog.findMany({
        where: { action: 'landmark.distance_correct' },
      });
      expect(audit?.data).toMatchObject({
        body: { meters: 7_000 },
        before: expect.arrayContaining([
          expect.objectContaining({ meters: 1_000, isManual: false }),
        ]) as unknown[],
      });
    });

    it('mengoreksi lagi pasangan yang sudah manual mengganti nilainya', async () => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);
      await correct(auth, { fromId: a?.id, toId: b?.id, meters: 4_800 }).expect(200);

      await correct(auth, { fromId: a?.id, toId: b?.id, meters: 5_100 }).expect(200);

      expect((await prisma.landmarkDistance.findMany()).map((row) => row.meters)).toEqual([
        5_100, 5_100,
      ]);
    });

    it('jarak 0 diperbolehkan (dua patokan di titik yang sama)', async () => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);

      await correct(auth, { fromId: a?.id, toId: b?.id, meters: 0 }).expect(200);
    });

    it('patokan tidak ada → 404 LANDMARK_NOT_FOUND dan tidak ada yang tersimpan', async () => {
      const auth = await owner();
      const [a] = await createLandmarks(prisma, 1);

      const res = await correct(auth, { fromId: a?.id, toId: 'tidak-ada', meters: 100 }).expect(
        404,
      );

      expect((res.body as ErrorBody).error.code).toBe('LANDMARK_NOT_FOUND');
      expect(await prisma.landmarkDistance.count()).toBe(0);
    });

    it.each([
      ['asal = tujuan', (a: string) => ({ fromId: a, toId: a, meters: 100 })],
      ['jarak negatif', (a: string, b: string) => ({ fromId: a, toId: b, meters: -1 })],
      ['jarak pecahan', (a: string, b: string) => ({ fromId: a, toId: b, meters: 10.5 })],
      [
        'jarak terlalu besar',
        (a: string, b: string) => ({ fromId: a, toId: b, meters: 1_000_001 }),
      ],
      ['jarak bukan angka', (a: string, b: string) => ({ fromId: a, toId: b, meters: '100' })],
      ['tanpa jarak', (a: string, b: string) => ({ fromId: a, toId: b })],
      ['tanpa tujuan', (a: string) => ({ fromId: a, meters: 100 })],
    ])('menolak %s → 400 VALIDATION_ERROR', async (_label, build) => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);

      const res = await correct(auth, build(a?.id ?? '', b?.id ?? '')).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });

    it.each([Role.ADMIN, Role.COORDINATOR])('%s ditolak (403)', async (role) => {
      const { auth } = await createUserAndLogin(app, prisma, { role });
      const [a, b] = await createLandmarks(prisma, 2);

      await correct(auth, { fromId: a?.id, toId: b?.id, meters: 100 }).expect(403);
    });
  });

  describe('GET /landmark-distances', () => {
    it('semua yang login boleh membaca, dengan filter fromId dan toId', async () => {
      const [a, b, c] = await createLandmarks(prisma, 3);
      await seedAuto([a?.id ?? '', b?.id ?? '', c?.id ?? '']);
      const { auth } = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      const all = await api()
        .get('/api/v1/landmark-distances')
        .set('Authorization', auth)
        .expect(200);
      const fromA = await api()
        .get(`/api/v1/landmark-distances?fromId=${a?.id}`)
        .set('Authorization', auth)
        .expect(200);
      const pair = await api()
        .get(`/api/v1/landmark-distances?fromId=${a?.id}&toId=${b?.id}`)
        .set('Authorization', auth)
        .expect(200);

      expect((all.body as DistanceBody).data).toHaveLength(6);
      expect((fromA.body as DistanceBody).data).toHaveLength(2);
      expect((pair.body as DistanceBody).data).toHaveLength(1);
    });

    it('tanpa login → 401', async () => {
      await api().get('/api/v1/landmark-distances').expect(401);
    });
  });

  describe('perubahan patokan memengaruhi jarak', () => {
    const patchLandmark = (auth: string, id: string, body: object): request.Test =>
      api().patch(`/api/v1/landmarks/${id}`).set('Authorization', auth).send(body);

    it('memindahkan patokan menghapus jarak otomatisnya (basi) tetapi mempertahankan yang manual', async () => {
      const auth = await owner();
      const [a, b, c] = await createLandmarks(prisma, 3);
      await seedAuto([a?.id ?? '', b?.id ?? '', c?.id ?? '']);
      await prisma.landmarkDistance.update({
        where: { fromId_toId: { fromId: a?.id ?? '', toId: b?.id ?? '' } },
        data: { isManual: true, meters: 777 },
      });

      await patchLandmark(auth, a?.id ?? '', { lat: -8.9 }).expect(200);

      const left = await prisma.landmarkDistance.findMany();
      // tersisa: manual a→b, dan pasangan b↔c yang tidak menyangkut a
      expect(left.filter((row) => row.fromId === a?.id || row.toId === a?.id)).toHaveLength(1);
      expect(left.find((row) => row.isManual)?.meters).toBe(777);
      expect(left).toHaveLength(3);
    });

    it('mengganti nama atau zona (lokasi tidak bergeser) tidak menghapus jarak', async () => {
      const auth = await owner();
      const [a, b] = await createLandmarks(prisma, 2);
      await seedAuto([a?.id ?? '', b?.id ?? '']);

      await patchLandmark(auth, a?.id ?? '', { name: 'Nama Baru' }).expect(200);
      await patchLandmark(auth, a?.id ?? '', { lat: a?.lat, lng: a?.lng }).expect(200);

      expect(await prisma.landmarkDistance.count()).toBe(2);
    });

    it('menghapus patokan ikut menghapus semua jarak yang menyangkut dirinya, termasuk manual', async () => {
      const auth = await owner();
      const [a, b, c] = await createLandmarks(prisma, 3);
      await seedAuto([a?.id ?? '', b?.id ?? '', c?.id ?? '']);
      await prisma.landmarkDistance.updateMany({
        where: { fromId: a?.id },
        data: { isManual: true },
      });

      await api().delete(`/api/v1/landmarks/${a?.id}`).set('Authorization', auth).expect(200);

      const left = await prisma.landmarkDistance.findMany();
      expect(left).toHaveLength(2);
      expect(left.every((row) => row.fromId !== a?.id && row.toId !== a?.id)).toBe(true);
    });
  });

  it('database menolak jarak negatif atau ke diri sendiri (CHECK), walau aplikasi dilewati', async () => {
    const [a, b] = await createLandmarks(prisma, 2);

    await expect(
      prisma.landmarkDistance.create({
        data: { fromId: a?.id ?? '', toId: b?.id ?? '', meters: -5 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.landmarkDistance.create({
        data: { fromId: a?.id ?? '', toId: a?.id ?? '', meters: 5 },
      }),
    ).rejects.toThrow();
  });

  it('Swagger memuat endpoint jarak', async () => {
    const res = await api().get('/api/docs-json').expect(200);

    expect(Object.keys((res.body as { paths: object }).paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/landmark-distances',
        '/api/v1/landmarks/distances/recompute',
      ]),
    );
  });
});
