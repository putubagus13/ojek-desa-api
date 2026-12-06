import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

interface LandmarkBody {
  data: { id: string; name: string; lat: number; lng: number; zoneId: string; zoneCode: string };
}
interface ListBody {
  data: LandmarkBody['data'][];
}

describe('Landmarks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const zone = (code: string): Promise<string> =>
    prisma.zone.create({ data: { code, name: `Zona ${code}` } }).then((z) => z.id);
  const create = (auth: string, body: object): request.Test =>
    api().post('/api/v1/landmarks').set('Authorization', auth).send(body);
  const valid = (zoneId: string, overrides: object = {}): object => ({
    name: 'Pasar Desa',
    lat: -8.4095,
    lng: 115.1889,
    zoneId,
    ...overrides,
  });
  const idOf = (res: request.Response): string => (res.body as LandmarkBody).data.id;
  const list = async (auth: string, query = ''): Promise<LandmarkBody['data'][]> =>
    (
      (await api().get(`/api/v1/landmarks${query}`).set('Authorization', auth).expect(200))
        .body as ListBody
    ).data;

  describe('POST /landmarks', () => {
    it('membuat patokan dengan koordinat dibulatkan ke 6 desimal dan kode zonanya', async () => {
      const auth = await owner();
      const zoneId = await zone('A');

      const res = await create(
        auth,
        valid(zoneId, { lat: -8.409512345678, lng: 115.188987654321 }),
      ).expect(201);

      expect((res.body as LandmarkBody).data).toMatchObject({
        name: 'Pasar Desa',
        lat: -8.409512,
        lng: 115.188988,
        zoneId,
        zoneCode: 'A',
      });
    });

    it('mencatat pembuatan di audit log', async () => {
      const auth = await owner();
      const res = await create(auth, valid(await zone('A'))).expect(201);

      const [row] = await prisma.auditLog.findMany({ where: { action: 'landmark.create' } });

      expect(row).toMatchObject({ entity: 'Landmark', entityId: idOf(res) });
    });

    it('zona tidak ada → 400 LANDMARK_ZONE_INVALID dan tidak ada patokan terbuat', async () => {
      const auth = await owner();

      const res = await create(auth, valid('tidak-ada')).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('LANDMARK_ZONE_INVALID');
      expect(await prisma.landmark.count()).toBe(0);
    });

    it('koordinat (0, 0) ditolak sebagai form yang belum diisi', async () => {
      const auth = await owner();

      const res = await create(auth, valid(await zone('A'), { lat: 0, lng: 0 })).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('LANDMARK_COORDINATES_INVALID');
    });

    it.each([
      ['lintang > 90', { lat: 90.5 }],
      ['lintang < -90', { lat: -91 }],
      ['bujur > 180', { lng: 181 }],
      ['bujur < -180', { lng: -180.1 }],
      ['lintang berupa teks', { lat: '-8.4' }],
      ['bujur hilang', { lng: undefined }],
      ['nama kosong', { name: '  ' }],
      ['nama terlalu panjang', { name: 'x'.repeat(101) }],
    ])('menolak %s → 400 VALIDATION_ERROR', async (_label, override) => {
      const auth = await owner();

      const res = await create(auth, valid(await zone('A'), override)).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /landmarks', () => {
    async function seed(auth: string): Promise<{ a: string; b: string }> {
      const [a, b] = [await zone('A'), await zone('B')];
      await create(auth, valid(a, { name: 'Pasar Desa' })).expect(201);
      await create(auth, valid(a, { name: 'balai desa', lat: -8.41 })).expect(201);
      await create(auth, valid(b, { name: 'SD Negeri 1', lat: -8.42 })).expect(201);
      return { a, b };
    }

    it('diurutkan menurut nama tanpa paginasi', async () => {
      const auth = await owner();
      await seed(auth);

      const names = (await list(auth)).map((l) => l.name);

      expect(names).toEqual(['balai desa', 'Pasar Desa', 'SD Negeri 1']);
    });

    it('filter zona dan pencarian nama (tanpa membedakan huruf)', async () => {
      const auth = await owner();
      const { b } = await seed(auth);

      expect(await list(auth, `?zoneId=${b}`)).toHaveLength(1);
      expect((await list(auth, '?q=DESA')).map((l) => l.name)).toEqual([
        'balai desa',
        'Pasar Desa',
      ]);
      expect(await list(auth, '?q=tidak-ada')).toEqual([]);
    });

    it.each([Role.ADMIN, Role.COORDINATOR])('%s boleh membaca daftar patokan', async (role) => {
      await seed(await owner());
      const { auth } = await createUserAndLogin(app, prisma, { role });

      expect(await list(auth)).toHaveLength(3);
    });
  });

  describe('PATCH /landmarks/:id', () => {
    const patch = (auth: string, id: string, body: object): request.Test =>
      api().patch(`/api/v1/landmarks/${id}`).set('Authorization', auth).send(body);

    it('memindahkan ke zona lain dan mengganti nama; audit menyimpan kondisi sebelumnya', async () => {
      const auth = await owner();
      const [a, b] = [await zone('A'), await zone('B')];
      const id = idOf(await create(auth, valid(a)).expect(201));

      const res = await patch(auth, id, { zoneId: b, name: 'Pasar Baru' }).expect(200);

      expect((res.body as LandmarkBody).data).toMatchObject({ zoneCode: 'B', name: 'Pasar Baru' });
      const [row] = await prisma.auditLog.findMany({ where: { action: 'landmark.update' } });
      expect(row?.data).toMatchObject({ before: { name: 'Pasar Desa', zoneCode: 'A' } });
    });

    it('mengubah sebagian koordinat saja tidak menghapus koordinat lainnya', async () => {
      const auth = await owner();
      const id = idOf(await create(auth, valid(await zone('A'))).expect(201));

      const res = await patch(auth, id, { lat: -8.5 }).expect(200);

      expect((res.body as LandmarkBody).data).toMatchObject({ lat: -8.5, lng: 115.1889 });
    });

    it('hasil akhir (0, 0) hasil penggabungan ditolak dan tidak ada yang berubah', async () => {
      const auth = await owner();
      const zoneId = await zone('A');
      const id = idOf(await create(auth, valid(zoneId, { lat: 0, lng: 115.1 })).expect(201));

      const res = await patch(auth, id, { lng: 0, name: 'Tidak boleh tersimpan' }).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('LANDMARK_COORDINATES_INVALID');
      expect((await prisma.landmark.findUniqueOrThrow({ where: { id } })).name).toBe('Pasar Desa');
    });

    it('zona tujuan tidak ada → 400; patokan tidak ada → 404; body kosong → 400', async () => {
      const auth = await owner();
      const id = idOf(await create(auth, valid(await zone('A'))).expect(201));

      expect(
        ((await patch(auth, id, { zoneId: 'x' }).expect(400)).body as ErrorBody).error.code,
      ).toBe('LANDMARK_ZONE_INVALID');
      expect(
        ((await patch(auth, 'tidak-ada', { name: 'x' }).expect(404)).body as ErrorBody).error.code,
      ).toBe('LANDMARK_NOT_FOUND');
      await patch(auth, id, {}).expect(400);
    });
  });

  describe('DELETE /landmarks/:id dan hubungannya dengan zona', () => {
    it('menghapus patokan, mencatat kondisi sebelumnya, dan id yang sama berikutnya 404', async () => {
      const auth = await owner();
      const id = idOf(await create(auth, valid(await zone('A'))).expect(201));

      await api().delete(`/api/v1/landmarks/${id}`).set('Authorization', auth).expect(200);
      await api().delete(`/api/v1/landmarks/${id}`).set('Authorization', auth).expect(404);

      const [row] = await prisma.auditLog.findMany({ where: { action: 'landmark.delete' } });
      expect(row?.data).toMatchObject({ before: { name: 'Pasar Desa' } });
    });

    it('zona yang masih punya patokan tidak bisa dihapus → 409 ZONE_IN_USE; bisa setelah patokan dihapus', async () => {
      const auth = await owner();
      const zoneId = await zone('A');
      const id = idOf(await create(auth, valid(zoneId)).expect(201));

      const blocked = await api()
        .delete(`/api/v1/zones/${zoneId}`)
        .set('Authorization', auth)
        .expect(409);
      await api().delete(`/api/v1/landmarks/${id}`).set('Authorization', auth).expect(200);
      await api().delete(`/api/v1/zones/${zoneId}`).set('Authorization', auth).expect(200);

      expect((blocked.body as ErrorBody).error).toMatchObject({
        code: 'ZONE_IN_USE',
        details: { landmarkCount: 1 },
      });
    });

    it('daftar zona menampilkan jumlah patokan per zona', async () => {
      const auth = await owner();
      const zoneId = await zone('A');
      await create(auth, valid(zoneId)).expect(201);
      await create(auth, valid(zoneId, { name: 'Balai' })).expect(201);

      const res = await api().get('/api/v1/zones').set('Authorization', auth).expect(200);

      expect((res.body as { data: { landmarkCount: number }[] }).data[0]?.landmarkCount).toBe(2);
    });
  });

  it.each([Role.ADMIN, Role.COORDINATOR])('%s tidak boleh mengubah patokan (403)', async (role) => {
    const ownerAuth = await owner();
    const zoneId = await zone('A');
    const id = idOf(await create(ownerAuth, valid(zoneId)).expect(201));
    const { auth } = await createUserAndLogin(app, prisma, { role });

    await create(auth, valid(zoneId)).expect(403);
    await api()
      .patch(`/api/v1/landmarks/${id}`)
      .set('Authorization', auth)
      .send({ name: 'x' })
      .expect(403);
    await api().delete(`/api/v1/landmarks/${id}`).set('Authorization', auth).expect(403);
    expect(await prisma.landmark.count()).toBe(1);
  });

  it('tanpa login → 401; Swagger memuat endpoint patokan', async () => {
    await api().get('/api/v1/landmarks').expect(401);
    const res = await api().get('/api/docs-json').expect(200);

    expect(Object.keys((res.body as { paths: object }).paths)).toEqual(
      expect.arrayContaining(['/api/v1/landmarks', '/api/v1/landmarks/{id}']),
    );
  });
});
