import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

interface CustomerBody {
  data: {
    id: string;
    phone: string;
    name: string | null;
    mustPrepay: boolean;
    note: string | null;
  };
}
interface ListBody {
  data: CustomerBody['data'][];
  meta: { total: number };
}

describe('Customers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const adminAuth = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { role: Role.ADMIN })).auth;
  const create = (auth: string, body: object): request.Test =>
    api().post('/api/v1/customers').set('Authorization', auth).send(body);
  const search = async (auth: string, q: string): Promise<ListBody> =>
    (await api().get('/api/v1/customers').query({ q }).set('Authorization', auth).expect(200))
      .body as ListBody;

  describe('POST /customers', () => {
    it.each(['0812-3456-7890', '+62 812 3456 7890', '6281234567890', '81234567890'])(
      'menyimpan nomor "%s" dalam bentuk baku 6281234567890',
      async (phone) => {
        const auth = await adminAuth();

        const res = await create(auth, { phone, name: 'Sari' }).expect(201);

        expect((res.body as CustomerBody).data).toMatchObject({
          phone: '6281234567890',
          name: 'Sari',
          mustPrepay: false,
          note: null,
        });
      },
    );

    it('nomor yang sama dengan format berbeda → 409 CUSTOMER_PHONE_TAKEN beserta id customer yang ada', async () => {
      const auth = await adminAuth();
      const first = await create(auth, { phone: '0812-3456-7890' }).expect(201);

      const res = await create(auth, { phone: '+62 812 3456 7890' }).expect(409);

      const { error } = res.body as ErrorBody & { error: { details: { customerId: string } } };
      expect(error.code).toBe('CUSTOMER_PHONE_TAKEN');
      expect(error.details.customerId).toBe((first.body as CustomerBody).data.id);
      expect(await prisma.customer.count()).toBe(1);
    });

    it('dua permintaan bersamaan dengan nomor sama: satu berhasil, satu 409 (bukan 500)', async () => {
      const auth = await adminAuth();

      const results = await Promise.all([
        create(auth, { phone: '081234567890' }),
        create(auth, { phone: '+6281234567890' }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('menandai mustPrepay dan catatan saat mendaftarkan', async () => {
      const auth = await adminAuth();

      const res = await create(auth, {
        phone: '081234567890',
        mustPrepay: true,
        note: 'Pernah batal mendadak',
      }).expect(201);

      expect((res.body as CustomerBody).data).toMatchObject({
        mustPrepay: true,
        note: 'Pernah batal mendadak',
      });
    });

    it.each([
      ['nomor telepon rumah', { phone: '021-5551234' }],
      ['nomor luar negeri', { phone: '+1 415 555 2671' }],
      ['bukan angka', { phone: 'abc' }],
      ['tanpa nomor', { name: 'Tanpa nomor' }],
      ['nama kosong', { phone: '081234567890', name: '   ' }],
      ['mustPrepay bukan boolean', { phone: '081234567890', mustPrepay: 'ya' }],
    ])('menolak %s → 400', async (_label, body) => {
      const auth = await adminAuth();

      const res = await create(auth, body).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /customers (FR-CUS-01)', () => {
    async function seed(auth: string): Promise<void> {
      await create(auth, { phone: '081234567890', name: 'Sari Dewi' }).expect(201);
      await create(auth, { phone: '081298765432', name: 'Budi Santoso', mustPrepay: true }).expect(
        201,
      );
      await create(auth, { phone: '085211112222' }).expect(201);
    }

    it.each([
      ['0812', 2],
      ['+62 812', 2],
      ['62812', 2],
      ['812', 2],
      ['0852', 1],
      ['5432', 1],
      ['0812-3456', 1],
      ['sari', 1],
      ['SANTOSO', 1],
      ['tidak ada', 0],
    ])('pencarian "%s" → %i hasil', async (q, expected) => {
      const auth = await adminAuth();
      await seed(auth);

      expect((await search(auth, q)).meta.total).toBe(expected);
    });

    it('tanpa kata kunci mengembalikan semua, berpaginasi; filter mustPrepay bekerja', async () => {
      const auth = await adminAuth();
      await seed(auth);

      const all = await api()
        .get('/api/v1/customers?pageSize=2')
        .set('Authorization', auth)
        .expect(200);
      const prepay = await api()
        .get('/api/v1/customers?mustPrepay=true')
        .set('Authorization', auth)
        .expect(200);

      expect((all.body as ListBody).meta.total).toBe(3);
      expect((all.body as ListBody).data).toHaveLength(2);
      expect((prepay.body as ListBody).data.map((c) => c.name)).toEqual(['Budi Santoso']);
    });

    it.each(['mustPrepay=ya', 'page=0', 'pageSize=500'])(
      'query tidak valid "%s" → 400',
      async (query) => {
        const auth = await adminAuth();

        await api().get(`/api/v1/customers?${query}`).set('Authorization', auth).expect(400);
      },
    );
  });

  describe('PATCH /customers/:id', () => {
    const patch = (auth: string, id: string, body: object): request.Test =>
      api().patch(`/api/v1/customers/${id}`).set('Authorization', auth).send(body);

    it('mengubah nama, mustPrepay, dan catatan; null menghapus nama dan catatan', async () => {
      const auth = await adminAuth();
      const id = (
        (await create(auth, { phone: '081234567890', name: 'Sari', note: 'x' }).expect(201))
          .body as CustomerBody
      ).data.id;

      const updated = await patch(auth, id, { name: 'Sari Dewi', mustPrepay: true }).expect(200);
      const cleared = await patch(auth, id, { name: null, note: null }).expect(200);

      expect((updated.body as CustomerBody).data).toMatchObject({
        name: 'Sari Dewi',
        mustPrepay: true,
        note: 'x',
      });
      expect((cleared.body as CustomerBody).data).toMatchObject({
        name: null,
        note: null,
        mustPrepay: true,
      });
    });

    it('nomor tidak bisa diganti: field phone diabaikan', async () => {
      const auth = await adminAuth();
      const id = ((await create(auth, { phone: '081234567890' }).expect(201)).body as CustomerBody)
        .data.id;

      await patch(auth, id, { name: 'Baru', phone: '085211112222' }).expect(200);

      expect((await prisma.customer.findUniqueOrThrow({ where: { id } })).phone).toBe(
        '6281234567890',
      );
    });

    it('customer tidak ada → 404; body kosong → 400', async () => {
      const auth = await adminAuth();
      const id = ((await create(auth, { phone: '081234567890' }).expect(201)).body as CustomerBody)
        .data.id;

      expect(
        ((await patch(auth, 'tidak-ada', { name: 'x' }).expect(404)).body as ErrorBody).error.code,
      ).toBe('CUSTOMER_NOT_FOUND');
      await patch(auth, id, {}).expect(400);
    });
  });

  describe('privasi (NFR-05)', () => {
    it('nomor lengkap tidak pernah masuk audit log; hanya versi tersamar', async () => {
      const auth = await adminAuth();
      const id = (
        (await create(auth, { phone: '0812-3456-7890' }).expect(201)).body as CustomerBody
      ).data.id;
      await api()
        .patch(`/api/v1/customers/${id}`)
        .set('Authorization', auth)
        .send({ name: 'Sari' })
        .expect(200);

      const rows = await prisma.auditLog.findMany({ where: { entity: 'Customer' } });
      const dump = JSON.stringify(rows);

      expect(rows).toHaveLength(2);
      expect(dump).not.toContain('6281234567890');
      expect(dump).not.toContain('3456-7890');
      expect(dump).toContain('****');
    });
  });

  describe('akses', () => {
    it('OWNER dan ADMIN boleh; COORDINATOR ditolak; tanpa login 401', async () => {
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      await create(owner.auth, { phone: '081234567890' }).expect(201);
      await api().get('/api/v1/customers').set('Authorization', coordinator.auth).expect(403);
      await create(coordinator.auth, { phone: '085211112222' }).expect(403);
      await api().get('/api/v1/customers').expect(401);
    });

    it('admin tidak perlu shift aktif untuk mengelola customer', async () => {
      const auth = await adminAuth();

      await create(auth, { phone: '081234567890' }).expect(201);
    });
  });

  it('Swagger memuat endpoint customer', async () => {
    const res = await api().get('/api/docs-json').expect(200);

    expect(Object.keys((res.body as { paths: object }).paths)).toEqual(
      expect.arrayContaining(['/api/v1/customers', '/api/v1/customers/{id}']),
    );
  });
});
