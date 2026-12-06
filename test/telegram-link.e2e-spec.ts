import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import {
  createAdminOnShift,
  createDriver,
  createUserAndLogin,
  createZone,
} from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { commandUpdate, sendUpdate } from './helpers/telegram-updates';

interface LinkBody {
  data: { link: string; qrCode: string; expiresAt: string };
}

const LINK_PATTERN = /^https:\/\/t\.me\/ojek_desa_uji_bot\?start=([A-Za-z0-9_-]{32})$/;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const DRIVER_TG = 5001;

describe('Link aktivasi dan penautan Telegram (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const makeLink = (auth: string, id: string): request.Test =>
    api().post(`/api/v1/drivers/${id}/activation-link`).set('Authorization', auth);
  const codeOf = (link: string): string => LINK_PATTERN.exec(link)?.[1] ?? '';
  const driverRow = (id: string): ReturnType<typeof prisma.driver.findUniqueOrThrow> =>
    prisma.driver.findUniqueOrThrow({ where: { id } });
  const errorCode = (res: request.Response): string => (res.body as ErrorBody).error.code;

  async function issue(
    auth: string,
    driverId?: string,
  ): Promise<{ id: string; code: string; body: LinkBody['data'] }> {
    const id = driverId ?? (await createDriver(prisma)).id;
    const res = await makeLink(auth, id).expect(201);
    const body = (res.body as LinkBody).data;
    return { id, code: codeOf(body.link), body };
  }

  describe('POST /drivers/:id/activation-link', () => {
    it('mengembalikan link t.me, QR PNG base64, dan masa berlaku 24 jam', async () => {
      const { body } = await issue(await owner());

      expect(body.link).toMatch(LINK_PATTERN);
      expect(body.qrCode).toMatch(/^data:image\/png;base64,/);
      const png = Buffer.from(body.qrCode.replace('data:image/png;base64,', ''), 'base64');
      expect(png.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
      expect(png.length).toBeGreaterThan(500);
      const hours = (new Date(body.expiresAt).getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(23.9);
      expect(hours).toBeLessThanOrEqual(24);
    });

    it('database hanya menyimpan hash, tidak pernah kodenya; detail driver menandai link berlaku', async () => {
      const auth = await owner();
      const { id, code } = await issue(auth);

      const row = await driverRow(id);
      const detail = await api()
        .get(`/api/v1/drivers/${id}`)
        .set('Authorization', auth)
        .expect(200);

      expect(row.activationCodeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(code);
      expect(JSON.stringify(detail.body)).not.toContain(code);
      expect(
        (detail.body as { data: { activationExpiresAt: string } }).data.activationExpiresAt,
      ).toBeTruthy();
      const audit = JSON.stringify(await prisma.auditLog.findMany());
      expect(audit).not.toContain(code);
    });

    it('membuat ulang mematikan link sebelumnya', async () => {
      const auth = await owner();
      const first = await issue(auth);
      const second = await issue(auth, first.id);

      await sendUpdate(app, commandUpdate(`/start ${first.code}`, DRIVER_TG));

      expect(second.code).not.toBe(first.code);
      expect((await driverRow(first.id)).accountStatus).toBe('PENDING_ACTIVATION');
      expect(fake.texts().at(-1)).toContain('tidak valid atau sudah kedaluwarsa');
    });

    it('hanya OWNER; driver tidak ada → 404', async () => {
      const driver = await createDriver(prisma);
      const admin = await createAdminOnShift(app, prisma);

      await makeLink(admin.auth, driver.id).expect(403);
      expect(errorCode(await makeLink(await owner(), 'tidak-ada').expect(404))).toBe(
        'DRIVER_NOT_FOUND',
      );
    });

    it('driver BUSY → 409 DRIVER_BUSY dan tautannya tidak dilepas', async () => {
      const zone = await createZone(prisma);
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: BigInt(DRIVER_TG),
        workStatus: 'BUSY',
        zoneId: zone.id,
      });

      const res = await makeLink(await owner(), driver.id).expect(409);

      expect(errorCode(res)).toBe('DRIVER_BUSY');
      expect((await driverRow(driver.id)).telegramUserId).toBe(BigInt(DRIVER_TG));
    });
  });

  describe('/start <kode> di bot', () => {
    it('menautkan akun: LINKED, kode terpakai, id Telegram tersimpan, driver diberi tahu', async () => {
      const { id, code } = await issue(await owner());

      await sendUpdate(app, commandUpdate(`/start ${code}`, DRIVER_TG));

      const row = await driverRow(id);
      expect(row).toMatchObject({
        accountStatus: 'LINKED',
        telegramUserId: BigInt(DRIVER_TG),
        activationCodeHash: null,
        activationExpiresAt: null,
      });
      expect(fake.texts().at(-1)).toContain('berhasil ditautkan');
      expect(fake.texts().at(-1)).toContain('menunggu pengelola');
    });

    it('alur lengkap: link → tautkan → OWNER aktifkan → /menu menampilkan tombol zona', async () => {
      const auth = await owner();
      await createZone(prisma, 'A');
      const { id, code } = await issue(auth);
      await sendUpdate(app, commandUpdate(`/start ${code}`, DRIVER_TG));
      await sendUpdate(app, commandUpdate('/menu', DRIVER_TG));
      expect(fake.texts().at(-1)).toContain('menunggu diaktifkan pengelola');

      await api().post(`/api/v1/drivers/${id}/activate`).set('Authorization', auth).expect(200);
      await sendUpdate(app, commandUpdate('/menu', DRIVER_TG));

      const menu = fake.callsTo('sendMessage').at(-1)?.payload as {
        text: string;
        reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] };
      };
      expect(menu.text).toContain('Status: OFF');
      expect(menu.reply_markup.inline_keyboard.flat()).toEqual([
        { text: 'ON di Zona A', callback_data: 'on:A' },
      ]);
    });

    it('kode yang sudah terpakai tidak bisa dipakai akun Telegram lain', async () => {
      const { id, code } = await issue(await owner());
      await sendUpdate(app, commandUpdate(`/start ${code}`, DRIVER_TG));

      await sendUpdate(app, commandUpdate(`/start ${code}`, 5002));

      expect((await driverRow(id)).telegramUserId).toBe(BigInt(DRIVER_TG));
      expect(fake.texts().at(-1)).toContain('tidak valid atau sudah kedaluwarsa');
    });

    it('kode kedaluwarsa ditolak dan driver tidak berubah', async () => {
      const { id, code } = await issue(await owner());
      await prisma.driver.update({
        where: { id },
        data: { activationExpiresAt: new Date(Date.now() - 1000) },
      });

      await sendUpdate(app, commandUpdate(`/start ${code}`, DRIVER_TG));

      expect(await driverRow(id)).toMatchObject({
        accountStatus: 'PENDING_ACTIVATION',
        telegramUserId: null,
      });
      expect(fake.texts().at(-1)).toContain('tidak valid atau sudah kedaluwarsa');
    });

    it.each([
      '',
      'asal-asalan',
      'a'.repeat(32),
      `${'x'.repeat(31)}!`,
      '\'; DROP TABLE "Driver"; --',
    ])('kode asal %j ditolak tanpa mengubah data', async (garbage) => {
      const { id } = await issue(await owner());

      await sendUpdate(app, commandUpdate(`/start ${garbage}`.trim(), DRIVER_TG));

      expect(await driverRow(id)).toMatchObject({
        accountStatus: 'PENDING_ACTIVATION',
        telegramUserId: null,
      });
      expect(await prisma.driver.count()).toBe(1);
    });

    it('akun Telegram yang sudah tertaut ke driver lain → ditolak, link driver kedua tetap berlaku', async () => {
      const auth = await owner();
      const first = await issue(auth);
      await sendUpdate(app, commandUpdate(`/start ${first.code}`, DRIVER_TG));
      const second = await issue(auth);

      await sendUpdate(app, commandUpdate(`/start ${second.code}`, DRIVER_TG));

      expect(fake.texts().at(-1)).toContain('sudah tertaut ke driver lain');
      expect(await driverRow(second.id)).toMatchObject({
        accountStatus: 'PENDING_ACTIVATION',
        telegramUserId: null,
      });
      expect((await driverRow(second.id)).activationCodeHash).not.toBeNull();
    });

    it('dua akun membuka link yang sama bersamaan: hanya satu yang berhasil', async () => {
      const { id, code } = await issue(await owner());

      await Promise.all([
        sendUpdate(app, commandUpdate(`/start ${code}`, 6001)),
        sendUpdate(app, commandUpdate(`/start ${code}`, 6002)),
      ]);

      const row = await driverRow(id);
      expect(row.accountStatus).toBe('LINKED');
      expect([BigInt(6001), BigInt(6002)]).toContain(row.telegramUserId);
      expect(fake.texts().filter((t) => t.includes('berhasil ditautkan'))).toHaveLength(1);
    });
  });

  describe('membuat ulang link melepas tautan (FR-DRV-06)', () => {
    it('driver ACTIVE yang sedang READY: tautan lepas, kembali PENDING_ACTIVATION dan OFF; HP lama tidak bisa memakai bot', async () => {
      const auth = await owner();
      const zone = await createZone(prisma);
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: BigInt(DRIVER_TG),
        workStatus: 'READY',
        zoneId: zone.id,
        readySince: new Date(),
      });

      await makeLink(auth, driver.id).expect(201);
      await sendUpdate(app, commandUpdate('/menu', DRIVER_TG));

      expect(await driverRow(driver.id)).toMatchObject({
        accountStatus: 'PENDING_ACTIVATION',
        workStatus: 'OFF',
        telegramUserId: null,
        zoneId: null,
        readySince: null,
      });
      expect(fake.texts().at(-1)).toContain('belum tertaut');
    });

    it('driver baru bisa menaut ulang dengan HP baru dan aktif kembali setelah OWNER mengaktifkan', async () => {
      const auth = await owner();
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: BigInt(DRIVER_TG),
      });
      const { code } = await issue(auth, driver.id);

      await sendUpdate(app, commandUpdate(`/start ${code}`, 7777));
      await api()
        .post(`/api/v1/drivers/${driver.id}/activate`)
        .set('Authorization', auth)
        .expect(200);

      expect(await driverRow(driver.id)).toMatchObject({
        accountStatus: 'ACTIVE',
        telegramUserId: BigInt(7777),
      });
    });
  });
});
