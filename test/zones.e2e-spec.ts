import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

interface ZoneBody {
  data: { id: string; code: string; name: string; neighborIds: string[] };
}
interface ZoneListBody {
  data: ZoneBody['data'][];
}

describe('Zones (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const create = (auth: string, body: object): request.Test =>
    api().post('/api/v1/zones').set('Authorization', auth).send(body);
  const list = async (auth: string): Promise<ZoneBody['data'][]> =>
    ((await api().get('/api/v1/zones').set('Authorization', auth).expect(200)).body as ZoneListBody)
      .data;
  const makeZone = async (
    auth: string,
    code: string,
    neighborIds: string[] = [],
  ): Promise<string> =>
    ((await create(auth, { code, name: `Zona ${code}`, neighborIds }).expect(201)).body as ZoneBody)
      .data.id;

  describe('POST /zones', () => {
    it('membuat zona; kode dinormalkan ke huruf besar', async () => {
      const auth = await owner();

      const res = await create(auth, { code: ' ab ', name: 'Dusun Kaja' }).expect(201);

      expect((res.body as ZoneBody).data).toMatchObject({
        code: 'AB',
        name: 'Dusun Kaja',
        neighborIds: [],
      });
    });

    it('relasi tetangga otomatis dua arah', async () => {
      const auth = await owner();
      const a = await makeZone(auth, 'A');
      const b = await makeZone(auth, 'B', [a]);

      const zones = await list(auth);

      expect(zones.find((z) => z.id === a)?.neighborIds).toEqual([b]);
      expect(zones.find((z) => z.id === b)?.neighborIds).toEqual([a]);
    });

    it('daftar diurutkan menurut kode', async () => {
      const auth = await owner();
      for (const code of ['C', 'A', 'B']) await makeZone(auth, code);

      expect((await list(auth)).map((z) => z.code)).toEqual(['A', 'B', 'C']);
    });

    it('kode sudah dipakai (tanpa membedakan huruf) → 409 ZONE_CODE_TAKEN', async () => {
      const auth = await owner();
      await makeZone(auth, 'A');

      const res = await create(auth, { code: 'a', name: 'Lain' }).expect(409);

      expect((res.body as ErrorBody).error.code).toBe('ZONE_CODE_TAKEN');
    });

    it('dua permintaan bersamaan dengan kode sama: satu berhasil, satu 409 (bukan 500)', async () => {
      const auth = await owner();

      const results = await Promise.all([
        create(auth, { code: 'X', name: 'Satu' }),
        create(auth, { code: 'X', name: 'Dua' }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.zone.count()).toBe(1);
    });

    it('tetangga yang tidak ada → 400 ZONE_NEIGHBOR_INVALID dan zona tidak terbuat', async () => {
      const auth = await owner();

      const res = await create(auth, { code: 'A', name: 'A', neighborIds: ['tidak-ada'] }).expect(
        400,
      );

      expect((res.body as ErrorBody).error.code).toBe('ZONE_NEIGHBOR_INVALID');
      expect(await prisma.zone.count()).toBe(0);
    });

    it('duplikat pada daftar tetangga dibersihkan, bukan error', async () => {
      const auth = await owner();
      const a = await makeZone(auth, 'A');

      const res = await create(auth, { code: 'B', name: 'B', neighborIds: [a, a] }).expect(201);

      expect((res.body as ZoneBody).data.neighborIds).toEqual([a]);
      expect(await prisma.zoneNeighbor.count()).toBe(2);
    });

    it.each([
      ['kode kosong', { code: '', name: 'A' }],
      ['kode terlalu panjang', { code: 'ABCDE', name: 'A' }],
      ['kode berisi simbol', { code: 'A-1', name: 'A' }],
      ['nama kosong', { code: 'A', name: '   ' }],
      ['tanpa nama', { code: 'A' }],
      ['neighborIds bukan array', { code: 'A', name: 'A', neighborIds: 'B' }],
    ])('menolak %s → 400 VALIDATION_ERROR', async (_label, body) => {
      const auth = await owner();

      const res = await create(auth, body).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('PATCH /zones/:id', () => {
    const patch = (auth: string, id: string, body: object): request.Test =>
      api().patch(`/api/v1/zones/${id}`).set('Authorization', auth).send(body);

    it('mengubah nama dan kode, dan mencatat kondisi sebelumnya di audit', async () => {
      const auth = await owner();
      const a = await makeZone(auth, 'A');

      const res = await patch(auth, a, { name: 'Nama Baru', code: 'a1' }).expect(200);

      expect((res.body as ZoneBody).data).toMatchObject({ code: 'A1', name: 'Nama Baru' });
      const [row] = await prisma.auditLog.findMany({ where: { action: 'zone.update' } });
      expect(row).toMatchObject({ entity: 'Zone', entityId: a });
      expect(row?.data).toMatchObject({ before: { code: 'A', name: 'Zona A' } });
    });

    it('neighborIds mengganti seluruh set: zona yang dilepas kehilangan relasi baliknya', async () => {
      const auth = await owner();
      const b = await makeZone(auth, 'B');
      const c = await makeZone(auth, 'C');
      const a = await makeZone(auth, 'A', [b]);

      await patch(auth, a, { neighborIds: [c] }).expect(200);

      const zones = await list(auth);
      expect(zones.find((z) => z.id === a)?.neighborIds).toEqual([c]);
      expect(zones.find((z) => z.id === b)?.neighborIds).toEqual([]);
      expect(zones.find((z) => z.id === c)?.neighborIds).toEqual([a]);
    });

    it('neighborIds kosong menghapus semua tetangga; tanpa neighborIds tetangga tidak berubah', async () => {
      const auth = await owner();
      const b = await makeZone(auth, 'B');
      const a = await makeZone(auth, 'A', [b]);

      await patch(auth, a, { name: 'Hanya nama' }).expect(200);
      expect((await list(auth)).find((z) => z.id === a)?.neighborIds).toEqual([b]);

      await patch(auth, a, { neighborIds: [] }).expect(200);
      expect(await prisma.zoneNeighbor.count()).toBe(0);
    });

    it('tidak boleh menjadi tetangga diri sendiri → 400 dan relasi lama tetap utuh', async () => {
      const auth = await owner();
      const b = await makeZone(auth, 'B');
      const a = await makeZone(auth, 'A', [b]);

      const res = await patch(auth, a, { neighborIds: [a] }).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('ZONE_NEIGHBOR_INVALID');
      expect(await prisma.zoneNeighbor.count()).toBe(2);
    });

    it('perubahan yang gagal di tengah (tetangga tidak ada) membatalkan perubahan nama juga', async () => {
      const auth = await owner();
      const a = await makeZone(auth, 'A');

      await patch(auth, a, { name: 'Tidak boleh tersimpan', neighborIds: ['tidak-ada'] }).expect(
        400,
      );

      expect((await prisma.zone.findUniqueOrThrow({ where: { id: a } })).name).toBe('Zona A');
    });

    it('kode yang bentrok → 409; zona tidak ada → 404; body kosong → 400', async () => {
      const auth = await owner();
      await makeZone(auth, 'A');
      const b = await makeZone(auth, 'B');

      expect(((await patch(auth, b, { code: 'A' }).expect(409)).body as ErrorBody).error.code).toBe(
        'ZONE_CODE_TAKEN',
      );
      expect(
        ((await patch(auth, 'tidak-ada', { name: 'x' }).expect(404)).body as ErrorBody).error.code,
      ).toBe('ZONE_NOT_FOUND');
      await patch(auth, b, {}).expect(400);
    });
  });

  describe('DELETE /zones/:id', () => {
    it('menghapus zona beserta relasi tetangganya di kedua sisi', async () => {
      const auth = await owner();
      const b = await makeZone(auth, 'B');
      const a = await makeZone(auth, 'A', [b]);

      const res = await api().delete(`/api/v1/zones/${a}`).set('Authorization', auth).expect(200);

      expect(res.body).toEqual({ data: null });
      expect(await prisma.zone.count()).toBe(1);
      expect(await prisma.zoneNeighbor.count()).toBe(0);
      expect((await list(auth))[0]?.neighborIds).toEqual([]);
    });

    it('mencatat kondisi zona yang dihapus di audit; id tidak ada → 404', async () => {
      const auth = await owner();
      const a = await makeZone(auth, 'A');

      await api().delete(`/api/v1/zones/${a}`).set('Authorization', auth).expect(200);
      await api().delete(`/api/v1/zones/${a}`).set('Authorization', auth).expect(404);

      const [row] = await prisma.auditLog.findMany({ where: { action: 'zone.delete' } });
      expect(row).toMatchObject({ entityId: a });
      expect(row?.data).toMatchObject({ before: { code: 'A' } });
    });
  });

  describe('akses', () => {
    it.each([Role.ADMIN, Role.COORDINATOR])(
      '%s boleh membaca tetapi tidak boleh mengubah',
      async (role) => {
        const ownerAuth = await owner();
        const a = await makeZone(ownerAuth, 'A');
        const { auth } = await createUserAndLogin(app, prisma, { role });

        expect(await list(auth)).toHaveLength(1);
        await create(auth, { code: 'B', name: 'B' }).expect(403);
        await api()
          .patch(`/api/v1/zones/${a}`)
          .set('Authorization', auth)
          .send({ name: 'x' })
          .expect(403);
        await api().delete(`/api/v1/zones/${a}`).set('Authorization', auth).expect(403);
        expect(await prisma.zone.count()).toBe(1);
      },
    );

    it('tanpa login → 401', async () => {
      await api().get('/api/v1/zones').expect(401);
      await api().post('/api/v1/zones').send({ code: 'A', name: 'A' }).expect(401);
    });
  });

  it('database menolak zona bertetangga dengan dirinya sendiri (CHECK), walau aplikasi dilewati', async () => {
    const auth = await owner();
    const a = await makeZone(auth, 'A');

    await expect(
      prisma.zoneNeighbor.create({ data: { zoneId: a, neighborId: a } }),
    ).rejects.toThrow();
  });

  it('Swagger memuat endpoint zona', async () => {
    const res = await api().get('/api/docs-json').expect(200);

    expect(Object.keys((res.body as { paths: object }).paths)).toEqual(
      expect.arrayContaining(['/api/v1/zones', '/api/v1/zones/{id}']),
    );
  });
});
