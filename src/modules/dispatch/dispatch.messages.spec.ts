import {
  RoundPost,
  WinnerDetail,
  formatPhoneDisplay,
  groupAssignedMessage,
  groupExpiredMessage,
  loserDm,
  roundPostMessage,
  winnerDm,
} from './dispatch.messages';

const post: RoundPost = {
  dailyNumber: 27,
  service: 'OJEK',
  pickupZoneName: 'Zona Pasar',
  pickupLandmark: 'Pasar Desa',
  dropLandmark: null,
  distanceMeters: 5_200,
  fare: 15_000,
  isOutOfZone: false,
  estPurchase: null,
  windowSec: 30,
  attempt: 1,
};
const detail: WinnerDetail = {
  dailyNumber: 27,
  service: 'TITIP',
  customerName: 'Sari Dewi',
  customerPhone: '6281234567890',
  pickupText: 'Warung Bu Ani, gang mawar no 3',
  dropText: 'Rumah Pak Made',
  distanceMeters: 5_200,
  fare: 15_000,
  estPurchase: 80_000,
  note: 'Bawa kantong',
  scheduledAt: null,
  timeZone: 'Asia/Makassar',
};

describe('formatPhoneDisplay', () => {
  it.each([
    ['6281234567890', '0812-3456-7890'],
    ['628123456789', '0812-3456-789'],
    ['08123456789', '0812-3456-789'],
    ['bukan-nomor', 'bukan-nomor'],
  ])('%s → %s', (input, expected) => {
    expect(formatPhoneDisplay(input)).toBe(expected);
  });
});

describe('roundPostMessage (grup)', () => {
  it('memuat nomor order, zona, patokan, jarak, tarif, dan batas waktu', () => {
    const text = roundPostMessage(post);

    expect(text).toContain('ORDER #027 — Ojek');
    expect(text).not.toContain('##');
    expect(text).toContain('Zona jemput: Zona Pasar');
    expect(text).toContain('Jemput: Pasar Desa');
    expect(text).toContain('5,2 km');
    expect(text).toContain('Rp15.000');
    expect(text).toContain('dalam 30 detik');
  });

  it('titik bebas tidak pernah menampilkan alamatnya, hanya "di luar patokan"', () => {
    const text = roundPostMessage({ ...post, pickupLandmark: null });

    expect(text).toContain('Jemput: titik di luar patokan');
    expect(text).not.toContain('gang');
  });

  it('tidak pernah memuat nomor telepon atau nama customer', () => {
    expect(roundPostMessage(post)).not.toMatch(/\d{9,}|\+62|Sari/);
  });

  it('ronde ulang diberi tanda 🔔; luar zona dan perkiraan belanja disebut', () => {
    const text = roundPostMessage({
      ...post,
      attempt: 2,
      isOutOfZone: true,
      estPurchase: 80_000,
      service: 'TITIP',
    });

    expect(text).toContain('🔔');
    expect(text).toContain('luar zona');
    expect(text).toContain('Perkiraan belanja Rp80.000');
  });
});

describe('winnerDm', () => {
  it('memuat nomor customer (format terbaca), alamat, tarif, belanja, dan catatan', () => {
    const text = winnerDm(detail);

    expect(text).toContain('Sari Dewi · 0812-3456-7890');
    expect(text).toContain('Jemput: Warung Bu Ani, gang mawar no 3');
    expect(text).toContain('Rp15.000');
    expect(text).toContain('Perkiraan belanja Rp80.000');
    expect(text).toContain('Catatan: Bawa kantong');
    expect(text).toContain('Tekan OTW');
  });

  it('tanpa nama customer, belanja, jadwal, dan catatan: baris itu tidak muncul', () => {
    const text = winnerDm({ ...detail, customerName: null, estPurchase: null, note: null });

    expect(text).toContain('Customer: - ·');
    expect(text).not.toContain('Perkiraan belanja');
    expect(text).not.toContain('Catatan');
  });

  it('order terjadwal menyebut waktu jemput menurut zona waktu aplikasi', () => {
    expect(winnerDm({ ...detail, scheduledAt: new Date('2026-12-07T03:00:00Z') })).toContain(
      'Jadwal jemput',
    );
  });
});

describe('winnerDm menurut status', () => {
  it.each([
    ['ASSIGNED', 'Tekan OTW'],
    ['HEADING_PICKUP', 'Tekan JEMPUT'],
    ['ON_TRIP', 'Tekan SELESAI'],
    ['COMPLETED', 'selesai ✅'],
    ['CANCELLED', 'dibatalkan'],
  ] as const)('%s memberi petunjuk yang sesuai', (status, expected) => {
    expect(winnerDm({ ...detail, status })).toContain(expected);
  });

  it('tanpa status dianggap baru ditetapkan', () => {
    expect(winnerDm(detail)).toContain('Tekan OTW');
  });
});

describe('pesan lain', () => {
  it('pesan grup setelah penetapan dan kedaluwarsa tidak memuat data customer', () => {
    expect(groupAssignedMessage(27, 'Made', 'DK 1234 AB')).toBe('✅ #027 → Made (DK 1234 AB)');
    expect(groupExpiredMessage(27, true)).toContain('Dicari ulang');
    expect(groupExpiredMessage(27, false)).toContain('Admin akan menanganinya');
  });

  it.each(['LOST_ZONE', 'LOST_ORDERS', 'LOST_WAIT', 'LOST_TIME', 'INELIGIBLE'] as const)(
    'alasan kalah %s dijelaskan dengan jujur dan berbeda',
    (reason) => {
      expect(loserDm(27, reason)).toContain('#027');
    },
  );

  it('setiap alasan kalah punya teks yang berbeda', () => {
    const texts = (
      ['LOST_ZONE', 'LOST_ORDERS', 'LOST_WAIT', 'LOST_TIME', 'INELIGIBLE'] as const
    ).map((r) => loserDm(27, r));

    expect(new Set(texts).size).toBe(5);
  });
});
