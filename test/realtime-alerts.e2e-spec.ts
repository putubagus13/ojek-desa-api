import { INestApplication } from '@nestjs/common';
import { OrderStatus, Role } from '@prisma/client';
import request from 'supertest';
import { OrderAlertScanner } from '../src/modules/orders/order-alert.scanner';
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
  eventsUntilProbe,
  listenOnRandomPort,
} from './helpers/realtime-client';

const MINUTE_MS = 60_000;

describe('Alert order (e2e)', () => {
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

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const scan = (): Promise<void> => app.get(OrderAlertScanner).scan();

  /** Nama event sampai order probe tiba: semua yang seharusnya sudah terkirim ada di dalamnya. */
  const sequence = (fx: OrderFixture, listener: Listener): Promise<string[]> =>
    eventsUntilProbe(listener, () => createOrderViaApi(app, fx));

  async function setup(): Promise<{
    fx: OrderFixture;
    listener: Listener;
    order: OrderBody['data'];
  }> {
    const fx = await setupOrderFixture(app, prisma);
    // Tracker hidup selama aplikasi; alert order dari test sebelumnya (DB sudah di-reset) dipadamkan dulu
    // sebelum listener tersambung, supaya tidak muncul sebagai event di test ini.
    await scan();
    const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
    const listener = await connectListener(baseUrl, owner.session.accessToken);
    listeners.push(listener);
    const order = await createOrderViaApi(app, fx);
    await listener.waitForCount(1);
    return { fx, listener, order };
  }

  const moveTo = (id: string, status: OrderStatus, minutesAgo: number): Promise<unknown> =>
    prisma.order.update({
      where: { id },
      data: { status, statusChangedAt: new Date(Date.now() - minutesAgo * MINUTE_MS) },
    });

  it('ASSIGNED melewati batas → alert.raised sekali, walau dipindai berulang', async () => {
    const { fx, listener, order } = await setup();
    await moveTo(order.id, 'ASSIGNED', 6);

    await scan();
    await scan();

    expect(await sequence(fx, listener)).toEqual(['order.created', 'alert.raised']);
    expect(listener.events[1]?.payload).toEqual({
      type: 'NOT_HEADING',
      orderId: order.id,
      message: expect.stringContaining('#001 sudah 6 menit') as string,
    });
  });

  it('di bawah batas belum ada alert', async () => {
    const { fx, listener, order } = await setup();
    await moveTo(order.id, 'ASSIGNED', 4);

    await scan();

    expect(await sequence(fx, listener)).toEqual(['order.created']);
  });

  it('batas mengikuti pengaturan alert.notHeadingMin', async () => {
    const { fx, listener, order } = await setup();
    const owner = await createUserAndLogin(app, prisma, { username: 'owner2', role: Role.OWNER });
    await api()
      .put('/api/v1/settings')
      .set('Authorization', owner.auth)
      .send({ values: { 'alert.notHeadingMin': 15 } })
      .expect(200);
    await moveTo(order.id, 'ASSIGNED', 10);

    await scan();

    expect(await sequence(fx, listener)).toEqual(['order.created']);
  });

  it('pindah ke HEADING_PICKUP memadamkan alert lama; batasnya memakai noPickupMin', async () => {
    const { fx, listener, order } = await setup();
    await moveTo(order.id, 'ASSIGNED', 6);
    await scan();
    await moveTo(order.id, 'HEADING_PICKUP', 6);
    await scan();

    expect(await sequence(fx, listener)).toEqual([
      'order.created',
      'alert.raised',
      'alert.cleared',
    ]);
    expect(listener.events[2]?.payload).toMatchObject({ type: 'NOT_HEADING', orderId: order.id });

    await moveTo(order.id, 'HEADING_PICKUP', 21);
    await scan();
    expect(await sequence(fx, listener)).toEqual([
      'order.created',
      'alert.raised',
      'alert.cleared',
      'order.created',
      'alert.raised',
    ]);
    expect(listener.events[4]?.payload).toMatchObject({ type: 'NO_PICKUP' });
  });

  it('order selesai yang tidak lagi dipindai → alert.cleared', async () => {
    const { fx, listener, order } = await setup();
    await moveTo(order.id, 'ASSIGNED', 6);
    await scan();
    await moveTo(order.id, 'COMPLETED', 0);

    await scan();

    expect(await sequence(fx, listener)).toEqual([
      'order.created',
      'alert.raised',
      'alert.cleared',
    ]);
  });

  it('membatalkan order bermasalah lewat API memadamkan alert seketika, tanpa menunggu pemindaian', async () => {
    const { fx, listener, order } = await setup();
    await moveTo(order.id, 'ASSIGNED', 6);
    await scan();

    await api()
      .post(`/api/v1/orders/${order.id}/cancel`)
      .set('Authorization', fx.auth)
      .send({ reason: 'uji' })
      .expect(200);

    expect(await sequence(fx, listener)).toEqual([
      'order.created',
      'alert.raised',
      'order.updated',
      'order.status_changed',
      'alert.cleared',
    ]);
  });

  it('kartu di daftar dan detail membawa alert; order normal null', async () => {
    const { fx, order } = await setup();
    const normal = await createOrderViaApi(app, fx);
    await moveTo(order.id, 'ASSIGNED', 12);

    const list = await api().get('/api/v1/orders').set('Authorization', fx.auth).expect(200);
    const detail = await api()
      .get(`/api/v1/orders/${order.id}`)
      .set('Authorization', fx.auth)
      .expect(200);

    const cards = (list.body as { data: { id: string; alert: unknown }[] }).data;
    expect(cards.find((c) => c.id === order.id)?.alert).toMatchObject({
      type: 'NOT_HEADING',
      minutes: 12,
    });
    expect(cards.find((c) => c.id === normal.id)?.alert).toBeNull();
    expect((detail.body as { data: { alert: unknown } }).data.alert).toMatchObject({
      type: 'NOT_HEADING',
    });
  });
});
