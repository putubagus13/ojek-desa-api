import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

interface SettingRow {
  key: string;
  value: unknown;
  default: unknown;
  isDefault: boolean;
  unit: string | null;
  updatedByName: string | null;
}
interface HistoryBody {
  data: {
    by: { name: string } | null;
    reason: string | null;
    changes: { key: string; from: unknown; to: unknown }[];
  }[];
  meta: { total: number };
}

describe('Settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp(
    (context) => {
      app = context.app;
      prisma = context.prisma;
    },
    { defaultServiceHours: true },
  );

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = (): ReturnType<typeof createUserAndLogin> =>
    createUserAndLogin(app, prisma, { username: 'owner', name: 'Pak Bos', role: Role.OWNER });
  const put = (auth: string, body: object): request.Test =>
    api().put('/api/v1/settings').set('Authorization', auth).send(body);
  const rowOf = (res: request.Response, key: string): SettingRow | undefined =>
    (res.body as { data: SettingRow[] }).data.find((row) => row.key === key);

  describe('GET /settings', () => {
    it.each([Role.OWNER, Role.ADMIN, Role.COORDINATOR])(
      '%s boleh membaca; semua key bernilai bawaan PRD',
      async (role) => {
        const { auth } = await createUserAndLogin(app, prisma, { role });

        const res = await api().get('/api/v1/settings').set('Authorization', auth).expect(200);

        expect(rowOf(res, 'tariff.talanganFee')).toMatchObject({
          value: 2_000,
          default: 2_000,
          isDefault: true,
          unit: 'rupiah',
        });
        expect(rowOf(res, 'tariff.talanganLimit')?.value).toBe(100_000);
        const table = rowOf(res, 'tariff.kmFares');
        expect(table).toMatchObject({ isDefault: true, unit: 'rupiah per km' });
        expect(table?.value).toHaveLength(50);
        expect((table?.value as number[])[9]).toBe(27_500);
        expect(rowOf(res, 'app.timezone')?.value).toBe('Asia/Jakarta');
        expect(rowOf(res, 'dispatch.scheduledLeadMin')).toMatchObject({
          value: 60,
          isDefault: true,
          unit: 'menit',
        });
        expect(rowOf(res, 'report.slowConfirmMin')).toMatchObject({
          value: 5,
          isDefault: true,
          group: 'report',
        });
        expect((res.body as { data: unknown[] }).data).toHaveLength(20);
      },
    );

    it('tanpa login → 401', async () => {
      await api().get('/api/v1/settings').expect(401);
    });
  });

  describe('PUT /settings', () => {
    it('OWNER mengubah fee talangan: berlaku langsung, tercatat siapa yang mengubah', async () => {
      const { auth } = await owner();

      const res = await put(auth, { values: { 'tariff.talanganFee': 2_500 } }).expect(200);

      expect(rowOf(res, 'tariff.talanganFee')).toMatchObject({
        value: 2_500,
        isDefault: false,
        updatedByName: 'Pak Bos',
      });
      const again = await api().get('/api/v1/settings').set('Authorization', auth).expect(200);
      expect(rowOf(again, 'tariff.talanganFee')?.value).toBe(2_500);
    });

    it('batas talangan bisa diubah, dan key lain tetap bawaan', async () => {
      const { auth } = await owner();

      const res = await put(auth, { values: { 'tariff.talanganLimit': 150_000 } }).expect(200);

      expect(rowOf(res, 'tariff.talanganLimit')?.value).toBe(150_000);
      expect(rowOf(res, 'tariff.talanganFee')).toMatchObject({ value: 2_000, isDefault: true });
    });

    it('hanya key yang benar-benar berubah yang ditulis ke database', async () => {
      const { auth } = await owner();

      await put(auth, {
        values: { 'tariff.beyondKmFare': 4_000, 'tariff.zoneLimitMeters': 12_000 },
      }).expect(200);

      const stored = await prisma.appSetting.findMany();
      expect(stored.map((row) => row.key)).toEqual(['tariff.zoneLimitMeters']);
    });

    it('mengubah beberapa key sekaligus dalam satu permintaan', async () => {
      const { auth } = await owner();

      await put(auth, {
        values: {
          'service.openAt': '06:00',
          'service.closeAt': '20:00',
          'app.timezone': 'Asia/Makassar',
        },
      }).expect(200);

      expect(await prisma.appSetting.count()).toBe(3);
    });

    it.each([Role.ADMIN, Role.COORDINATOR])(
      '%s ditolak (403) dan tidak ada yang berubah',
      async (role) => {
        const { auth } = await createUserAndLogin(app, prisma, { role });

        await put(auth, { values: { 'tariff.beyondKmFare': 1 } }).expect(403);

        expect(await prisma.appSetting.count()).toBe(0);
      },
    );

    it.each([
      ['key tidak dikenal', { values: { 'tariff.tidakAda': 1 } }],
      ['dispatch.mode (milik S6)', { values: { 'dispatch.mode': 'MANUAL' } }],
      ['values kosong', { values: {} }],
      ['tanpa values', {}],
      ['nilai negatif', { values: { 'tariff.beyondKmFare': -1 } }],
      ['nilai pecahan', { values: { 'tariff.beyondKmFare': 10.5 } }],
      ['nilai bertipe salah', { values: { 'tariff.beyondKmFare': '4000' } }],
      ['tabel tarif kosong', { values: { 'tariff.kmFares': [] } }],
      ['tabel tarif bukan array', { values: { 'tariff.kmFares': 10_000 } }],
      ['harga negatif di tabel', { values: { 'tariff.kmFares': [10_000, -500] } }],
      ['key tarif lama (pita tetap)', { values: { 'tariff.minFare': 10_000 } }],
      ['pembulatan 0', { values: { 'tariff.roundingStep': 0 } }],
      ['jam tidak valid', { values: { 'service.openAt': '5:30' } }],
      ['zona waktu tidak dikenal', { values: { 'app.timezone': 'Mars/Olympus' } }],
      ['alasan terlalu pendek', { values: { 'tariff.beyondKmFare': 4_500 }, reason: 'ok' }],
    ])('menolak %s → 400 VALIDATION_ERROR dan tidak menulis apa pun', async (_label, body) => {
      const { auth } = await owner();

      const res = await put(auth, body).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
      expect(await prisma.appSetting.count()).toBe(0);
    });

    it.each([
      [
        'tabel tarif yang harganya turun di km berikutnya',
        { 'tariff.kmFares': [12_000, 10_000] },
        'tariff.kmFares',
      ],
      [
        'harga tabel bukan kelipatan roundingStep',
        { 'tariff.kmFares': [10_000, 12_300] },
        'tariff.kmFares',
      ],
      [
        'roundingStep dinaikkan hingga tabel bawaan tidak lagi kelipatannya',
        { 'tariff.roundingStep': 1_000 },
        'tariff.kmFares',
      ],
      [
        'penetapan cepat lebih lama dari jendela minat',
        { 'dispatch.fastAssignSec': 60 },
        'dispatch.fastAssignSec',
      ],
      ['jam buka setelah jam tutup', { 'service.openAt': '22:00' }, 'service.closeAt'],
    ])(
      'menolak %s terhadap pengaturan yang tidak ikut dikirim → 400 SETTINGS_INCONSISTENT',
      async (_label, values, key) => {
        const { auth } = await owner();

        const res = await put(auth, { values }).expect(400);

        const { error } = res.body as ErrorBody & { error: { details: { key: string }[] } };
        expect(error.code).toBe('SETTINGS_INCONSISTENT');
        expect(error.details.map((d) => d.key)).toContain(key);
      },
    );

    it('semua-atau-tidak-sama-sekali: satu key valid tidak ikut tersimpan bila kombinasinya tidak konsisten', async () => {
      const { auth } = await owner();

      await put(auth, {
        values: { 'tariff.beyondKmFare': 5_000, 'tariff.kmFares': [12_000, 10_000] },
      }).expect(400);

      expect(await prisma.appSetting.count()).toBe(0);
    });

    it('nilai tersimpan yang rusak (diedit manual di DB) jatuh ke bawaan, bukan membuat error', async () => {
      const { auth } = await owner();
      await prisma.appSetting.create({ data: { key: 'tariff.beyondKmFare', value: 'rusak' } });

      const res = await api().get('/api/v1/settings').set('Authorization', auth).expect(200);

      expect(rowOf(res, 'tariff.beyondKmFare')?.value).toBe(4_000);
    });
  });

  describe('GET /settings/history (catatan perubahan)', () => {
    it('mencatat siapa, kapan, alasan, dan nilai lama → baru; terbaru lebih dulu', async () => {
      const { auth } = await owner();
      await put(auth, {
        values: { 'tariff.talanganFee': 2_500 },
        reason: 'Biaya operasional naik',
      }).expect(200);
      await put(auth, {
        values: { 'tariff.talanganFee': 3_000, 'tariff.talanganLimit': 120_000 },
      }).expect(200);

      const res = await api()
        .get('/api/v1/settings/history')
        .set('Authorization', auth)
        .expect(200);

      const body = res.body as HistoryBody;
      expect(body.meta.total).toBe(2);
      expect(body.data[0]).toMatchObject({ by: { name: 'Pak Bos' }, reason: null });
      expect(body.data[0]?.changes).toEqual(
        expect.arrayContaining([
          { key: 'tariff.talanganFee', from: 2_500, to: 3_000 },
          { key: 'tariff.talanganLimit', from: 100_000, to: 120_000 },
        ]),
      );
      expect(body.data[1]).toMatchObject({
        by: { name: 'Pak Bos' },
        reason: 'Biaya operasional naik',
      });
      expect(body.data[1]?.changes).toEqual([
        { key: 'tariff.talanganFee', from: 2_000, to: 2_500 },
      ]);
    });

    it('permintaan yang tidak mengubah apa pun tercatat dengan daftar perubahan kosong', async () => {
      const { auth } = await owner();

      await put(auth, { values: { 'tariff.beyondKmFare': 4_000 } }).expect(200);

      const res = await api()
        .get('/api/v1/settings/history')
        .set('Authorization', auth)
        .expect(200);
      expect((res.body as HistoryBody).data[0]?.changes).toEqual([]);
    });

    it('perubahan yang ditolak (400) tidak masuk riwayat', async () => {
      const { auth } = await owner();
      await put(auth, { values: { 'tariff.kmFares': [12_000, 10_000] } }).expect(400);

      const res = await api()
        .get('/api/v1/settings/history')
        .set('Authorization', auth)
        .expect(200);

      expect((res.body as HistoryBody).meta.total).toBe(0);
    });

    it('alasan juga tersimpan di kolom audit log, dan paginasi bekerja', async () => {
      const { auth } = await owner();
      for (const fee of [2_100, 2_200, 2_300]) {
        await put(auth, {
          values: { 'tariff.talanganFee': fee },
          reason: `fee jadi ${fee}`,
        }).expect(200);
      }

      const page = await api()
        .get('/api/v1/settings/history?pageSize=2')
        .set('Authorization', auth)
        .expect(200);

      expect((page.body as HistoryBody).data).toHaveLength(2);
      expect((page.body as HistoryBody).meta.total).toBe(3);
      const audit = await prisma.auditLog.findMany({ where: { action: 'settings.update' } });
      expect(audit.map((row) => row.reason).sort()).toEqual([
        'fee jadi 2100',
        'fee jadi 2200',
        'fee jadi 2300',
      ]);
    });

    it.each([Role.ADMIN, Role.COORDINATOR])('%s ditolak melihat riwayat (403)', async (role) => {
      const { auth } = await createUserAndLogin(app, prisma, { role });

      await api().get('/api/v1/settings/history').set('Authorization', auth).expect(403);
    });
  });

  it('Swagger memuat endpoint pengaturan', async () => {
    const res = await api().get('/api/docs-json').expect(200);

    expect(Object.keys((res.body as { paths: object }).paths)).toEqual(
      expect.arrayContaining(['/api/v1/settings', '/api/v1/settings/history']),
    );
  });
});
