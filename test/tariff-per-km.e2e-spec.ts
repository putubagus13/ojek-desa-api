import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { defaultKmFares } from '../src/modules/tariff/tariff.calculator';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

interface QuoteBody {
  data: {
    fare: number;
    billableKm: number;
    isOutOfZone: boolean;
    breakdown: { source: string; billableKm: number };
  };
}
interface HistoryBody {
  data: { changes: { key: string; from: unknown; to: unknown }[] }[];
}

describe('Tarif per kilometer (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  // Tes ini menghitung baris AppSetting, jadi jam layanan 24 jam bawaan helper tidak boleh disisipkan.
  useE2eApp(
    (context) => {
      app = context.app;
      prisma = context.prisma;
    },
    { defaultServiceHours: true },
  );

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const setTable = (auth: string, kmFares: number[], extra: object = {}): request.Test =>
    api()
      .put('/api/v1/settings')
      .set('Authorization', auth)
      .send({ values: { 'tariff.kmFares': kmFares, ...extra } });
  const fareAt = async (auth: string, distanceMeters: number): Promise<number> =>
    (
      (
        await api()
          .post('/api/v1/tariff/quote')
          .set('Authorization', auth)
          .send({ service: 'OJEK', distanceMeters })
          .expect(200)
      ).body as QuoteBody
    ).data.fare;

  it('tabel bawaan meniru PRD: km 1–3 Rp10.000, km 4 Rp12.500, km 10 Rp27.500, km 15 Rp56.500', async () => {
    const auth = await owner();

    expect(await fareAt(auth, 2_000)).toBe(10_000);
    expect(await fareAt(auth, 3_001)).toBe(12_500);
    expect(await fareAt(auth, 10_000)).toBe(27_500);
    expect(await fareAt(auth, 15_000)).toBe(56_500);
  });

  it('SETIAP kilometer bisa diberi harga sendiri: 20 km dengan harga berbeda-beda', async () => {
    const auth = await owner();
    const table = Array.from({ length: 20 }, (_, i) => 5_000 + i * 1_500); // km ke-k = 5.000 + (k-1) × 1.500
    await setTable(auth, table).expect(200);

    for (const [i, price] of table.entries()) {
      const km = i + 1;
      expect(await fareAt(auth, km * 1_000)).toBe(price); // tepat di batas km
      expect(await fareAt(auth, km * 1_000 - 400)).toBe(price); // di tengah km itu
    }
    expect(await fareAt(auth, 20_001)).toBe(5_000 + 19 * 1_500 + 4_000); // km ke-21 = ujung tabel + tarif tambahan
  });

  it('mengubah harga satu km tidak memengaruhi km lain', async () => {
    const auth = await owner();
    const table = defaultKmFares();
    table[4] = 16_000; // hanya km ke-5 (bawaan Rp15.000)
    await setTable(auth, table).expect(200);

    expect(await fareAt(auth, 4_000)).toBe(12_500);
    expect(await fareAt(auth, 5_000)).toBe(16_000);
    expect(await fareAt(auth, 6_000)).toBe(17_500);
  });

  it('lonjakan harga adalah data: OWNER bisa menghaluskan tarif di atas 10 km', async () => {
    const auth = await owner();
    const table = defaultKmFares().map((fare, i) => (i >= 10 ? 27_500 + (i - 9) * 2_500 : fare));
    await setTable(auth, table).expect(200);

    expect(await fareAt(auth, 10_000)).toBe(27_500);
    expect(await fareAt(auth, 10_001)).toBe(30_000);
    expect(await fareAt(auth, 15_000)).toBe(40_000);
  });

  it('di luar ujung tabel: harga km terakhir + selisih km × beyondKmFare, dan rinciannya menyebut BEYOND_TABLE', async () => {
    const auth = await owner();
    await setTable(auth, [10_000, 12_000, 15_000], { 'tariff.beyondKmFare': 3_500 }).expect(200);

    const res = await api()
      .post('/api/v1/tariff/quote')
      .set('Authorization', auth)
      .send({ service: 'OJEK', distanceMeters: 5_500 })
      .expect(200);

    const { data } = res.body as QuoteBody;
    expect(data.fare).toBe(15_000 + 3 * 3_500);
    expect(data.breakdown).toMatchObject({ source: 'BEYOND_TABLE', billableKm: 6 });
    expect(await fareAt(auth, 3_000)).toBe(15_000);
  });

  it('tabel satu baris diperbolehkan: semua jarak dihitung dari baris itu + tarif tambahan', async () => {
    const auth = await owner();
    await setTable(auth, [8_000], { 'tariff.beyondKmFare': 2_000 }).expect(200);

    expect(await fareAt(auth, 700)).toBe(8_000);
    expect(await fareAt(auth, 3_000)).toBe(12_000);
  });

  it('batas luar zona terpisah dari tabel: mengubahnya tidak mengubah harga', async () => {
    const auth = await owner();
    await api()
      .put('/api/v1/settings')
      .set('Authorization', auth)
      .send({ values: { 'tariff.zoneLimitMeters': 4_000 } })
      .expect(200);

    const res = await api()
      .post('/api/v1/tariff/quote')
      .set('Authorization', auth)
      .send({ service: 'OJEK', distanceMeters: 5_000 })
      .expect(200);

    expect((res.body as QuoteBody).data).toMatchObject({ fare: 15_000, isOutOfZone: true });
  });

  describe('validasi tabel', () => {
    it.each([
      [
        'harga turun di km berikutnya',
        [10_000, 12_500, 12_000],
        /km ke-3 lebih murah dari km ke-2/,
      ],
      ['harga bukan kelipatan roundingStep', [10_000, 12_300], /km ke-2.*kelipatan/],
    ])(
      'menolak %s → 400 SETTINGS_INCONSISTENT dengan nomor km yang salah, dan tabel lama tetap',
      async (_label, table, message) => {
        const auth = await owner();

        const res = await setTable(auth, table).expect(400);

        const { error } = res.body as ErrorBody & { error: { details: { message: string }[] } };
        expect(error.code).toBe('SETTINGS_INCONSISTENT');
        expect(error.details.map((d) => d.message).join(' ')).toMatch(message);
        expect(await fareAt(auth, 8_000)).toBe(22_500);
      },
    );

    it('roundingStep yang diubah ikut memvalidasi tabel yang tidak dikirim', async () => {
      const auth = await owner();

      const res = await api()
        .put('/api/v1/settings')
        .set('Authorization', auth)
        .send({ values: { 'tariff.roundingStep': 1_000 } })
        .expect(400);

      expect((res.body as ErrorBody).error.code).toBe('SETTINGS_INCONSISTENT');
    });

    it('harga bisa kelipatan lain bila roundingStep ikut diubah bersamaan', async () => {
      const auth = await owner();

      await setTable(auth, [10_000, 12_300, 14_700], { 'tariff.roundingStep': 100 }).expect(200);

      expect(await fareAt(auth, 2_000)).toBe(12_300);
    });

    it('lebih dari 100 km, kosong, atau berisi bukan angka bulat → 400 VALIDATION_ERROR', async () => {
      const auth = await owner();

      for (const table of [
        Array.from({ length: 101 }, (_, i) => 10_000 + i * 500),
        [],
        [10_000, 12_500.5],
        [10_000, 'x'],
      ]) {
        const res = await api()
          .put('/api/v1/settings')
          .set('Authorization', auth)
          .send({ values: { 'tariff.kmFares': table } })
          .expect(400);
        expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('tabel penuh 100 km diterima', async () => {
      const auth = await owner();

      await setTable(
        auth,
        Array.from({ length: 100 }, (_, i) => 10_000 + i * 500),
      ).expect(200);

      expect(await fareAt(auth, 100_000)).toBe(10_000 + 99 * 500);
    });
  });

  describe('catatan perubahan tabel', () => {
    it('riwayat menyimpan tabel lama dan baru beserta alasannya', async () => {
      const auth = await owner();
      const next = defaultKmFares();
      next[3] = 13_000;
      await api()
        .put('/api/v1/settings')
        .set('Authorization', auth)
        .send({ values: { 'tariff.kmFares': next }, reason: 'km ke-4 dinaikkan' })
        .expect(200);

      const res = await api()
        .get('/api/v1/settings/history')
        .set('Authorization', auth)
        .expect(200);

      const [entry] = (res.body as HistoryBody).data;
      expect(entry?.changes).toEqual([{ key: 'tariff.kmFares', from: defaultKmFares(), to: next }]);
    });

    it('mengirim tabel yang sama persis tidak dianggap perubahan dan tidak menulis ke database', async () => {
      const auth = await owner();

      await setTable(auth, defaultKmFares()).expect(200);

      expect(await prisma.appSetting.count()).toBe(0);
      const res = await api()
        .get('/api/v1/settings/history')
        .set('Authorization', auth)
        .expect(200);
      expect((res.body as HistoryBody).data[0]?.changes).toEqual([]);
    });
  });

  it('ADMIN dan COORDINATOR boleh meminta tarif tetapi tidak boleh mengubah tabel', async () => {
    for (const role of [Role.ADMIN, Role.COORDINATOR]) {
      const { auth } = await createUserAndLogin(app, prisma, { role });

      expect(await fareAt(auth, 2_000)).toBe(10_000);
      await setTable(auth, [1_000]).expect(403);
    }
  });
});
