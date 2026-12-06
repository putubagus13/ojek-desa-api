import {
  OrderMessageInput,
  confirmationMessage,
  formatKm,
  formatLocalDateTime,
  formatRupiah,
  searchingDriverMessage,
  thanksMessage,
} from './order-messages';

const base: OrderMessageInput = {
  dailyNumber: 27,
  service: 'OJEK',
  customerName: 'Sari Dewi',
  pickupText: 'Pasar Desa',
  dropText: 'SD Negeri 1',
  distanceMeters: 5_200,
  fare: 17_500,
  scheduledAt: null,
  prepayRequired: false,
  talangan: null,
  timeZone: 'Asia/Jakarta',
};

describe('formatRupiah', () => {
  it.each([
    [0, 'Rp0'],
    [500, 'Rp500'],
    [27_500, 'Rp27.500'],
    [1_250_000, 'Rp1.250.000'],
  ])('%i → %s', (value, expected) => {
    expect(formatRupiah(value)).toBe(expected);
  });
});

describe('formatKm', () => {
  it.each([
    [0, '0 km'],
    [300, '0,3 km'],
    [5_000, '5 km'],
    [5_200, '5,2 km'],
    [5_250, '5,3 km'],
    [12_040, '12 km'],
  ])('%i m → %s', (meters, expected) => {
    expect(formatKm(meters)).toBe(expected);
  });
});

describe('formatLocalDateTime', () => {
  it('memakai zona waktu aplikasi, bukan UTC', () => {
    const text = formatLocalDateTime(new Date('2026-12-07T07:30:00Z'), 'Asia/Jakarta');

    expect(text).toContain('7 Des 2026');
    expect(text).toContain('pukul 14.30');
  });

  it('zona waktu lain memberi jam berbeda', () => {
    expect(formatLocalDateTime(new Date('2026-12-07T07:30:00Z'), 'Asia/Makassar')).toContain(
      'pukul 15.30',
    );
  });
});

describe('confirmationMessage', () => {
  it('memuat nomor order, layanan, rute, jarak, tarif, dan ajakan konfirmasi', () => {
    const text = confirmationMessage(base);

    expect(text).toContain('#027');
    expect(text).toContain('Ojek');
    expect(text).toContain('Jemput: Pasar Desa');
    expect(text).toContain('Tujuan: SD Negeri 1');
    expect(text).toContain('5,2 km');
    expect(text).toContain('Rp17.500');
    expect(text).toMatch(/sudah sesuai/i);
  });

  it('menyapa dengan nama depan saja, atau tanpa nama bila tidak ada', () => {
    expect(confirmationMessage(base)).toContain('Halo Kak Sari,');
    expect(confirmationMessage({ ...base, customerName: null })).toContain('Halo Kak,');
    expect(confirmationMessage({ ...base, customerName: '   ' })).toContain('Halo Kak,');
  });

  it('order terjadwal menyebut waktu jemput', () => {
    const text = confirmationMessage({ ...base, scheduledAt: new Date('2026-12-07T07:30:00Z') });

    expect(text).toContain('Jadwal jemput');
    expect(text).toContain('pukul 14.30');
  });

  it('tanpa jadwal tidak menyebut jadwal', () => {
    expect(confirmationMessage(base)).not.toContain('Jadwal');
  });

  it('TITIP menjelaskan fee dan batas talangan, dan fee terpisah dari tarif', () => {
    const text = confirmationMessage({
      ...base,
      service: 'TITIP',
      talangan: { fee: 2_000, limit: 100_000 },
    });

    expect(text).toContain('Titip beli');
    expect(text).toContain('Fee talangan: Rp2.000');
    expect(text).toContain('Rp100.000');
    expect(text).toContain('Tarif: Rp17.500');
  });

  it('order wajib transfer meminta transfer lebih dulu', () => {
    const text = confirmationMessage({
      ...base,
      service: 'TITIP',
      prepayRequired: true,
      talangan: { fee: 2_000, limit: 100_000 },
    });

    expect(text).toMatch(/transfer/i);
  });

  it('order biasa tidak menyinggung transfer maupun talangan', () => {
    const text = confirmationMessage(base);

    expect(text).not.toMatch(/transfer|talangan/i);
  });

  it('tidak memuat nomor telepon customer', () => {
    expect(confirmationMessage(base)).not.toMatch(/\d{9,}/);
  });
});

describe('searchingDriverMessage dan thanksMessage', () => {
  it('memuat nomor order dan nama depan', () => {
    expect(searchingDriverMessage(base)).toContain('#027');
    expect(searchingDriverMessage(base)).toContain('Kak Sari');
    expect(thanksMessage(base)).toContain('#027');
    expect(thanksMessage(base)).toContain('Terima kasih');
  });

  it('tanpa nama tetap sopan', () => {
    expect(thanksMessage({ ...base, customerName: null })).toContain('Terima kasih Kak');
  });
});
