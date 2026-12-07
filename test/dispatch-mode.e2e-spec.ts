import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { TelegramService } from '../src/modules/telegram/telegram.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { createKeyOwner, elevationTokenOf } from './helpers/dispatch-key';
import { dispatchOrder, setupDispatch } from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createAdminOnShift, createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';

const REASON = 'Bot Telegram bermasalah, beralih ke manual';

interface ModeBody {
  data: {
    mode: string;
    changedAt: string | null;
    changedBy: { id: string; name: string } | null;
    bot: { health: string; lastError: string | null };
  };
}

describe('Mode dispatch global dan keadaan bot (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  let baseUrl: string;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeAll(async () => {
    baseUrl = await listenOnRandomPort(app);
  });
  beforeEach(() => fake.reset());

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const get = (auth: string): request.Test =>
    api().get('/api/v1/dispatch/mode').set('Authorization', auth);
  const put = (auth: string, body: object, token?: string): request.Test => {
    const call = api().put('/api/v1/dispatch/mode').set('Authorization', auth);
    if (token) call.set('X-Elevation-Token', token);
    return call.send(body);
  };

  it('bawaan AUTO, belum pernah diubah, bot sehat; bisa dibaca semua peran, tanpa login 401', async () => {
    const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
    const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
    const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });

    for (const who of [owner, coordinator, admin]) {
      const res = await get(who.auth).expect(200);
      expect((res.body as ModeBody).data).toEqual({
        mode: 'AUTO',
        changedAt: null,
        changedBy: null,
        bot: { health: 'healthy', lastError: null },
      });
    }
    await api().get('/api/v1/dispatch/mode').expect(401);
  });

  it('OWNER dengan elevation mengubah ke MANUAL: tersimpan, tercatat elevated beserta alasannya, dan semua peran menerima event', async () => {
    const owner = await createKeyOwner(app, prisma);
    const token = await elevationTokenOf(app, owner);
    const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
    const admin = await createAdminOnShift(app, prisma);
    const listeners: Listener[] = [];
    try {
      for (const who of [coordinator, admin])
        listeners.push(await connectListener(baseUrl, who.session.accessToken));

      const res = await put(owner.auth, { mode: 'MANUAL', reason: REASON }, token).expect(200);
      await Promise.all(
        listeners.map((l) => l.waitUntil((e) => e.name === 'dispatch.mode_changed')),
      );

      const body = (res.body as ModeBody).data;
      expect(body).toMatchObject({ mode: 'MANUAL', changedBy: { id: owner.user.id } });
      expect(body.changedAt).not.toBeNull();
      expect((await get(owner.auth).expect(200)).body as ModeBody).toMatchObject({
        data: { mode: 'MANUAL' },
      });
      for (const listener of listeners) {
        expect(
          listener.events.find((e) => e.name === 'dispatch.mode_changed')?.payload,
        ).toMatchObject({ mode: 'MANUAL', by: { id: owner.user.id } });
      }
      expect(
        await prisma.auditLog.findFirstOrThrow({ where: { action: 'dispatch.mode_change' } }),
      ).toMatchObject({ elevated: true, reason: REASON, userId: owner.user.id });
    } finally {
      listeners.forEach((l) => l.socket.close());
    }
  });

  it('mengubah ke mode yang sama tidak mengirim event baru', async () => {
    const owner = await createKeyOwner(app, prisma);
    const token = await elevationTokenOf(app, owner);
    const listener = await connectListener(baseUrl, owner.auth.replace('Bearer ', ''));
    try {
      await put(owner.auth, { mode: 'MANUAL', reason: REASON }, token).expect(200);
      await put(owner.auth, { mode: 'MANUAL', reason: REASON }, token).expect(200);
      await put(owner.auth, { mode: 'AUTO', reason: 'bot pulih' }, token).expect(200);
      await listener.waitUntil(
        (e) =>
          e.name === 'dispatch.mode_changed' && (e.payload as { mode: string }).mode === 'AUTO',
      );

      expect(listener.names().filter((n) => n === 'dispatch.mode_changed')).toHaveLength(2);
    } finally {
      listener.socket.close();
    }
  });

  it('menetapkan AUTO saat belum pernah diubah menyimpan penetapnya tanpa mengirim event', async () => {
    const owner = await createKeyOwner(app, prisma);
    const listener = await connectListener(baseUrl, owner.auth.replace('Bearer ', ''));
    try {
      const res = await put(
        owner.auth,
        { mode: 'AUTO', reason: REASON },
        await elevationTokenOf(app, owner),
      ).expect(200);
      await put(
        owner.auth,
        { mode: 'MANUAL', reason: REASON },
        await elevationTokenOf(app, owner),
      ).expect(200);
      await listener.waitUntil((e) => e.name === 'dispatch.mode_changed');

      expect((res.body as ModeBody).data).toMatchObject({
        mode: 'AUTO',
        changedBy: { id: owner.user.id },
      });
      expect(listener.names().filter((n) => n === 'dispatch.mode_changed')).toHaveLength(1);
    } finally {
      listener.socket.close();
    }
  });

  it('changedBy menunjuk OWNER yang terakhir mengubah', async () => {
    const first = await createKeyOwner(app, prisma);
    const second = await createKeyOwner(app, prisma);
    await put(
      first.auth,
      { mode: 'MANUAL', reason: REASON },
      await elevationTokenOf(app, first),
    ).expect(200);

    const res = await put(
      second.auth,
      { mode: 'AUTO', reason: 'bot pulih' },
      await elevationTokenOf(app, second),
    ).expect(200);

    expect((res.body as ModeBody).data.changedBy).toMatchObject({ id: second.user.id });
  });

  it('tanpa elevation → 403 ELEVATION_REQUIRED; mode tidak berubah', async () => {
    const owner = await createKeyOwner(app, prisma);

    expect(codeOf(await put(owner.auth, { mode: 'MANUAL', reason: REASON }).expect(403))).toBe(
      'ELEVATION_REQUIRED',
    );
    expect(((await get(owner.auth).expect(200)).body as ModeBody).data.mode).toBe('AUTO');
  });

  it('ADMIN berizin dispatch manual pun tidak boleh mengubah mode global (hanya OWNER); COORDINATOR 403', async () => {
    const owner = await createKeyOwner(app, prisma);
    const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
    const ownerToken = await elevationTokenOf(app, owner);

    await put(coordinator.auth, { mode: 'MANUAL', reason: REASON }, ownerToken).expect(403);
    const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });
    expect(
      codeOf(await put(admin.auth, { mode: 'MANUAL', reason: REASON }, ownerToken).expect(403)),
    ).toBe('FORBIDDEN_ROLE');
  });

  it.each([
    ['alasan kosong', { mode: 'MANUAL', reason: '' }],
    ['tanpa alasan', { mode: 'MANUAL' }],
    ['mode tidak dikenal', { mode: 'SEMI', reason: REASON }],
    ['field tak dikenal', { mode: 'MANUAL', reason: REASON, force: true }],
  ])('%s → 400', async (_label, body) => {
    const owner = await createKeyOwner(app, prisma);

    await put(owner.auth, body, await elevationTokenOf(app, owner)).expect(400);
  });

  it('nilai tersimpan yang rusak dibaca sebagai AUTO, tidak merusak aplikasi', async () => {
    const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
    await prisma.appSetting.create({ data: { key: 'dispatch.mode', value: { aneh: true } } });

    expect(((await get(owner.auth).expect(200)).body as ModeBody).data.mode).toBe('AUTO');
  });

  it('bot bermasalah (tiga gagal beruntun) tampil di keadaan mode, TANPA berpindah mode sendiri; pulih setelah satu sukses', async () => {
    const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
    const bot = app.get(TelegramService).bot;
    const send = (): Promise<unknown> =>
      (bot?.api.sendMessage(1, 'x') ?? Promise.resolve()).catch(() => undefined);
    fake.failNext(3, 500, 'sendMessage');

    for (let i = 0; i < 3; i += 1) await send();
    const degraded = ((await get(owner.auth).expect(200)).body as ModeBody).data;
    await send();
    const recovered = ((await get(owner.auth).expect(200)).body as ModeBody).data;

    expect(degraded).toMatchObject({ mode: 'AUTO', bot: { health: 'degraded' } });
    expect(degraded.bot.lastError).toContain('fake failure');
    expect(degraded.bot.lastError).not.toContain('123456789:');
    expect(recovered).toMatchObject({ mode: 'AUTO', bot: { health: 'healthy', lastError: null } });
  });

  it('mode MANUAL tidak memblokir dispatch otomatis (hanya default dan banner)', async () => {
    const owner = await createKeyOwner(app, prisma);
    await put(
      owner.auth,
      { mode: 'MANUAL', reason: REASON },
      await elevationTokenOf(app, owner),
    ).expect(200);
    const fix = await setupDispatch(app, prisma);

    await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
  });
});
