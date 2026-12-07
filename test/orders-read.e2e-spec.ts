import { INestApplication } from '@nestjs/common';
import { OrderStatus, Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createDriver, createUserAndLogin, setOrderStatus } from './helpers/factories';
import {
  OrderBody,
  OrderFixture,
  createOrderViaApi,
  setupOrderFixture,
} from './helpers/order-fixtures';

interface ListBody {
  data: OrderBody['data'][];
  meta: { total: number; page: number; pageSize: number };
}
interface EventsBody {
  data: {
    fromStatus: string | null;
    toStatus: string;
    actorType: string;
    actor: { name: string } | null;
    note: string | null;
  }[];
}
interface MessagesBody {
  data: { type: string; title: string; text: string }[];
}

describe('Order: baca, riwayat, dan teks siap salin (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const get = (auth: string, path: string): request.Test =>
    api().get(path).set('Authorization', auth);
  const setStatus = (id: string, status: OrderStatus): Promise<unknown> =>
    setOrderStatus(prisma, id, status);

  describe('GET /orders', () => {
    async function seed(fx: OrderFixture): Promise<string[]> {
      const ids: string[] = [];
      for (const customer of [
        { phone: '081234567890', name: 'Sari Dewi' },
        { phone: '081298765432', name: 'Budi Santoso' },
        { phone: '085211112222' },
      ]) {
        ids.push((await createOrderViaApi(app, fx, { customer })).id);
      }
      return ids;
    }

    it('terbaru lebih dulu, dengan paginasi', async () => {
      const fx = await setupOrderFixture(app, prisma);
      await seed(fx);

      const res = await get(fx.auth, '/api/v1/orders?pageSize=2').expect(200);

      const body = res.body as ListBody;
      expect(body.meta).toMatchObject({ total: 3, pageSize: 2 });
      expect(body.data.map((o) => o.dailyNumber)).toEqual([3, 2]);
    });

    it('filter status: satu atau beberapa dipisah koma', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const [first, second] = await seed(fx);
      await setStatus(first ?? '', 'CONFIRMED');
      await setStatus(second ?? '', 'CANCELLED');

      const confirmed = await get(fx.auth, '/api/v1/orders?status=CONFIRMED').expect(200);
      const active = await get(fx.auth, '/api/v1/orders?status=NEW,CONFIRMED').expect(200);

      expect((confirmed.body as ListBody).meta.total).toBe(1);
      expect((active.body as ListBody).meta.total).toBe(2);
    });

    it('filter tanggal memakai tanggal order menurut zona waktu aplikasi', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const [oldOrder] = await seed(fx);
      await prisma.order.update({
        where: { id: oldOrder ?? '' },
        data: { dateKey: '200101', code: '200101-001' },
      });
      const today = (await prisma.order.findFirstOrThrow({ where: { dateKey: { not: '200101' } } }))
        .dateKey;
      const isoToday = `20${today.slice(0, 2)}-${today.slice(2, 4)}-${today.slice(4, 6)}`;

      const todayRes = await get(fx.auth, `/api/v1/orders?date=${isoToday}`).expect(200);
      const oldRes = await get(fx.auth, '/api/v1/orders?date=2020-01-01').expect(200);

      expect((todayRes.body as ListBody).meta.total).toBe(2);
      expect((oldRes.body as ListBody).meta.total).toBe(1);
    });

    it.each([
      ['nomor harian "002"', '002', 1],
      ['kode lengkap bagian belakang', '-003', 1],
      ['nomor WA format 0812', '0812', 2],
      ['nomor WA format +62', '%2B62%20852', 1],
      ['nama (tanpa membedakan huruf)', 'santoso', 1],
      ['tidak ada yang cocok', 'zzz', 0],
    ])('pencarian %s', async (_label, q, expected) => {
      const fx = await setupOrderFixture(app, prisma);
      await seed(fx);

      const res = await get(fx.auth, `/api/v1/orders?q=${q}`).expect(200);

      expect((res.body as ListBody).meta.total).toBe(expected);
    });

    it('filter customerId menampilkan riwayat order satu customer (FR-CUS-04)', async () => {
      const fx = await setupOrderFixture(app, prisma);
      await createOrderViaApi(app, fx, { customer: { phone: '081234567890' } });
      const second = await createOrderViaApi(app, fx, { customer: { phone: '081234567890' } });
      await createOrderViaApi(app, fx, { customer: { phone: '085211112222' } });

      const res = await get(fx.auth, `/api/v1/orders?customerId=${second.customer.id}`).expect(200);

      expect((res.body as ListBody).meta.total).toBe(2);
    });

    it('filter driverId menampilkan riwayat order satu driver', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const [mine, , alsoMine] = await seed(fx);
      const driver = await createDriver(prisma, { accountStatus: 'ACTIVE' });
      await prisma.order.updateMany({
        where: { id: { in: [mine, alsoMine] } },
        data: { driverId: driver.id },
      });

      const res = await get(fx.auth, `/api/v1/orders?driverId=${driver.id}`).expect(200);

      const body = res.body as ListBody;
      expect(body.data.map((order) => order.id)).toEqual([alsoMine, mine]);
      expect(body.meta.total).toBe(2);
    });

    it.each([
      'status=SELESAI',
      'status=NEW,,CONFIRMED',
      'date=2026-02-30',
      'date=kemarin',
      'page=0',
      'pageSize=500',
    ])('query tidak valid "%s" → 400', async (query) => {
      const fx = await setupOrderFixture(app, prisma);

      await get(fx.auth, `/api/v1/orders?${query}`).expect(400);
    });

    it('ADMIN di luar shift boleh membaca; COORDINATOR ditolak; tanpa login 401', async () => {
      await setupOrderFixture(app, prisma);
      const offShift = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      await get(offShift.auth, '/api/v1/orders').expect(200);
      await get(coordinator.auth, '/api/v1/orders').expect(403);
      await api().get('/api/v1/orders').expect(401);
    });
  });

  describe('GET /orders/:id', () => {
    it('detail lengkap beserta pembuat order', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { note: 'Jemput di depan toko' });

      const res = await get(fx.auth, `/api/v1/orders/${order.id}`).expect(200);

      expect(res.body).toMatchObject({
        data: {
          id: order.id,
          code: order.code,
          cancelReason: null,
          createdBy: { name: 'Penguji' },
        },
      });
    });

    it('order tidak ada → 404 ORDER_NOT_FOUND', async () => {
      const fx = await setupOrderFixture(app, prisma);

      const res = await get(fx.auth, '/api/v1/orders/tidak-ada').expect(404);

      expect((res.body as ErrorBody).error.code).toBe('ORDER_NOT_FOUND');
    });
  });

  describe('GET /orders/:id/events (FR-ORD-04)', () => {
    it('berisi event pembuatan dengan nama admin, dan urutannya dari yang terlama', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      await prisma.orderEvent.create({
        data: {
          orderId: order.id,
          fromStatus: 'NEW',
          toStatus: 'CONFIRMED',
          actorType: 'SYSTEM',
          note: 'uji',
        },
      });

      const res = await get(fx.auth, `/api/v1/orders/${order.id}/events`).expect(200);

      const events = (res.body as EventsBody).data;
      expect(events.map((e) => e.toStatus)).toEqual(['NEW', 'CONFIRMED']);
      expect(events[0]).toMatchObject({
        fromStatus: null,
        actorType: 'ADMIN',
        actor: { name: 'Penguji' },
        note: 'Order dibuat',
      });
      expect(events[1]).toMatchObject({ actorType: 'SYSTEM', actor: null });
    });

    it('order tidak ada → 404', async () => {
      const fx = await setupOrderFixture(app, prisma);

      await get(fx.auth, '/api/v1/orders/tidak-ada/events').expect(404);
    });
  });

  describe('GET /orders/:id/messages (FR-ORD-07)', () => {
    const typesAt = async (
      fx: OrderFixture,
      id: string,
      status: OrderStatus,
    ): Promise<string[]> => {
      await setStatus(id, status);
      const res = await get(fx.auth, `/api/v1/orders/${id}/messages`).expect(200);
      return (res.body as MessagesBody).data.map((m) => m.type);
    };

    it('teks yang tersedia mengikuti status order', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const { id } = await createOrderViaApi(app, fx);

      expect(await typesAt(fx, id, 'NEW')).toEqual(['CONFIRMATION']);
      expect(await typesAt(fx, id, 'CONFIRMED')).toEqual(['CONFIRMATION', 'SEARCHING_DRIVER']);
      expect(await typesAt(fx, id, 'WAITING_DRIVER')).toEqual(['SEARCHING_DRIVER']);
      expect(await typesAt(fx, id, 'ASSIGNED')).toEqual(['DRIVER_INFO']);
      expect(await typesAt(fx, id, 'COMPLETED')).toEqual(['THANKS']);
      expect(await typesAt(fx, id, 'CANCELLED')).toEqual([]);
    });

    it('teks konfirmasi memuat rute, jarak, tarif, dan nama depan, tanpa nomor telepon', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await get(fx.auth, `/api/v1/orders/${order.id}/messages`).expect(200);

      const { text } = (res.body as MessagesBody).data[0] ?? { text: '' };
      expect(text).toContain('Halo Kak Sari,');
      expect(text).toContain('#001');
      expect(text).toContain('Jemput: Patokan 1');
      expect(text).toContain('Tujuan: Patokan 2');
      expect(text).toContain('5 km');
      expect(text).toContain('Rp15.000');
      expect(text).not.toMatch(/\d{9,}/);
    });

    it('TITIP menyebut fee talangan dari pengaturan terkini; wajib transfer meminta transfer', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      await api()
        .put('/api/v1/settings')
        .set('Authorization', owner.auth)
        .send({ values: { 'tariff.talanganFee': 3_000 } })
        .expect(200);
      const order = await createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });

      const res = await get(fx.auth, `/api/v1/orders/${order.id}/messages`).expect(200);

      const { text } = (res.body as MessagesBody).data[0] ?? { text: '' };
      expect(text).toContain('Titip beli');
      expect(text).toContain('Fee talangan: Rp3.000');
      expect(text).toMatch(/transfer/i);
    });

    it('order terjadwal menyebut waktu jemput', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, {
        scheduledAt: new Date(Date.now() + 5 * 3_600_000).toISOString(),
      });

      const res = await get(fx.auth, `/api/v1/orders/${order.id}/messages`).expect(200);

      expect((res.body as MessagesBody).data[0]?.text).toContain('Jadwal jemput');
    });

    it('order tidak ada → 404', async () => {
      const fx = await setupOrderFixture(app, prisma);

      await get(fx.auth, '/api/v1/orders/tidak-ada/messages').expect(404);
    });
  });
});
