import { INestApplication } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import { setOrderStatus } from './helpers/factories';
import { OrderBody, OrderFixture, postOrder, setupOrderFixture } from './helpers/order-fixtures';

const DISTANCE = 4_200;
const PICKUP_PIN = { lat: -5.230958, lng: 105.820786 };
const DROP_PIN = { lat: -5.241, lng: 105.83 };
const MOVED_PIN = { lat: -5.25, lng: 105.84 };

describe('Koordinat titik bebas pada order (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const customer = { phone: '081234567890', name: 'Sari Dewi' };
  const pinnedBody = (fx: OrderFixture, extra: object = {}): object => ({
    service: 'OJEK',
    customer,
    pickup: { text: 'Depan rumah Bu Sari', zoneId: fx.zoneId, ...PICKUP_PIN },
    drop: { text: 'Pasar Karang Anyar', ...DROP_PIN },
    distanceMeters: DISTANCE,
    ...extra,
  });
  const create = async (fx: OrderFixture, body: object): Promise<OrderBody['data']> =>
    ((await postOrder(app, fx.auth, body).expect(201)).body as OrderBody).data;
  const patch = (fx: OrderFixture, id: string, body: object): request.Test =>
    request(httpServer(app)).patch(`/api/v1/orders/${id}`).set('Authorization', fx.auth).send(body);
  const row = (id: string): ReturnType<typeof prisma.order.findUniqueOrThrow> =>
    prisma.order.findUniqueOrThrow({ where: { id } });
  const lastNote = async (orderId: string): Promise<string | null | undefined> =>
    (await prisma.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } })).at(-1)
      ?.note;

  it('(a) dua titik bebas berkoordinat: respons dan kolom database terisi', async () => {
    const fx = await setupOrderFixture(app, prisma);

    const order = await create(fx, pinnedBody(fx));

    expect(order.pickup).toMatchObject({ lat: PICKUP_PIN.lat, lng: PICKUP_PIN.lng });
    expect(order.drop).toMatchObject({ lat: DROP_PIN.lat, lng: DROP_PIN.lng });
    expect(await row(order.id)).toMatchObject({
      pickupLat: PICKUP_PIN.lat,
      pickupLng: PICKUP_PIN.lng,
      dropLat: DROP_PIN.lat,
      dropLng: DROP_PIN.lng,
    });
  });

  it('(b) body lama tanpa koordinat tetap 201 dan lat/lng bernilai null', async () => {
    const fx = await setupOrderFixture(app, prisma);

    const order = await create(fx, {
      service: 'OJEK',
      customer,
      pickup: { text: 'Warung Bu Ani', zoneId: fx.zoneId },
      drop: { landmarkId: fx.b },
      distanceMeters: DISTANCE,
    });

    expect(order.pickup).toMatchObject({ lat: null, lng: null });
    expect(order.drop).toMatchObject({ lat: null, lng: null });
  });

  it.each([
    [
      '(c) lat tanpa lng pada jemput',
      (z: string) => ({ pickup: { text: 'X', zoneId: z, lat: -5.2 } }),
    ],
    ['(c) lng tanpa lat pada tujuan', () => ({ drop: { text: 'X', lng: 105.8 } })],
    [
      'lat di luar rentang',
      (z: string) => ({ pickup: { text: 'X', zoneId: z, lat: 91, lng: 105.8 } }),
    ],
    ['lng di luar rentang', () => ({ drop: { text: 'X', lat: -5.2, lng: 181 } })],
  ])('%s → 400', async (_label, override) => {
    const fx = await setupOrderFixture(app, prisma);

    await postOrder(app, fx.auth, pinnedBody(fx, override(fx.zoneId))).expect(400);
  });

  it('(d) patokan yang membawa lat → 400 (objek strict menolak kunci asing)', async () => {
    const fx = await setupOrderFixture(app, prisma);

    await postOrder(app, fx.auth, {
      service: 'OJEK',
      customer,
      pickup: { landmarkId: fx.a, lat: -5.2, lng: 105.8 },
      drop: { landmarkId: fx.b },
    }).expect(400);
  });

  it('(e) ubah catatan saja pada order berpin: koordinat tetap', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const order = await create(fx, pinnedBody(fx));

    await patch(fx, order.id, { note: 'Lewat gang belakang' }).expect(200);

    expect(await row(order.id)).toMatchObject({
      pickupLat: PICKUP_PIN.lat,
      pickupLng: PICKUP_PIN.lng,
      dropLat: DROP_PIN.lat,
      dropLng: DROP_PIN.lng,
    });
  });

  it('(f) rute diganti ke patokan: koordinat menjadi null tanpa error CHECK', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const order = await create(fx, pinnedBody(fx));

    await patch(fx, order.id, { pickup: { landmarkId: fx.a }, drop: { landmarkId: fx.b } }).expect(
      200,
    );

    expect(await row(order.id)).toMatchObject({
      pickupLandmarkId: fx.a,
      pickupLat: null,
      pickupLng: null,
      dropLat: null,
      dropLng: null,
    });
  });

  it('(g) hanya koordinat berubah: tersimpan, riwayat memuat "titik peta", CONFIRMED tetap', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const order = await create(fx, pinnedBody(fx));
    await setOrderStatus(prisma, order.id, OrderStatus.CONFIRMED);

    await patch(fx, order.id, {
      pickup: { text: 'Depan rumah Bu Sari', zoneId: fx.zoneId, ...MOVED_PIN },
      drop: { text: 'Pasar Karang Anyar', ...DROP_PIN },
      distanceMeters: DISTANCE,
    }).expect(200);

    expect(await row(order.id)).toMatchObject({
      status: 'CONFIRMED',
      pickupLat: MOVED_PIN.lat,
      pickupLng: MOVED_PIN.lng,
    });
    expect(await lastNote(order.id)).toBe('Order diubah (titik peta)');
  });

  it('(h) order tanpa pin yang diubah catatannya tetap tanpa pin', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const order = await create(fx, {
      service: 'OJEK',
      customer,
      pickup: { text: 'Warung Bu Ani', zoneId: fx.zoneId },
      drop: { landmarkId: fx.b },
      distanceMeters: DISTANCE,
    });

    await patch(fx, order.id, { note: 'Bawa jas hujan' }).expect(200);

    expect(await row(order.id)).toMatchObject({
      pickupLat: null,
      pickupLng: null,
      dropLat: null,
      dropLng: null,
    });
  });

  it('(i) database menolak setengah pasangan koordinat, walau API sudah memvalidasinya', async () => {
    // CHECK yang bernilai NULL (bukan false) lolos di PostgreSQL, jadi lat tanpa lng harus ditolak
    // secara eksplisit. Ini lapis kedua bila ada kode lain yang menulis kolom langsung.
    const fx = await setupOrderFixture(app, prisma);
    const order = await create(fx, pinnedBody(fx));

    await expect(
      prisma.order.update({ where: { id: order.id }, data: { pickupLng: null } }),
    ).rejects.toThrow();
    await expect(
      prisma.order.update({ where: { id: order.id }, data: { dropLat: null } }),
    ).rejects.toThrow();

    expect(await row(order.id)).toMatchObject({
      pickupLat: PICKUP_PIN.lat,
      pickupLng: PICKUP_PIN.lng,
      dropLat: DROP_PIN.lat,
      dropLng: DROP_PIN.lng,
    });
  });
});
