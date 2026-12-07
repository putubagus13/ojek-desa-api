import {
  OrderMessageInput,
  confirmationMessage,
  formatKm,
  formatLocalDateTime,
  formatRupiah,
  orderMessages,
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

describe('orderMessages (FR-ORD-07)', () => {
  const driver = { name: 'Budi Santoso', vehicle: 'Honda Beat hitam', plate: 'BE 1234 AB' };
  const withDriver = { ...base, driver, driverReplaced: false };
  const types = (status: Parameters<typeof orderMessages>[0], input = withDriver): string[] =>
    orderMessages(status, input).map((message) => message.type);

  it('memberi info driver selama order dipegang driver', () => {
    expect(types('ASSIGNED')).toEqual(['DRIVER_INFO']);
    expect(types('HEADING_PICKUP')).toEqual(['DRIVER_INFO']);
    expect(types('ON_TRIP')).toEqual(['DRIVER_INFO']);
  });

  it('memberi teks driver diganti bila penetapan sebelumnya batal', () => {
    const replaced = { ...withDriver, driverReplaced: true };

    expect(types('ASSIGNED', replaced)).toEqual(['DRIVER_CHANGED']);
    expect(types('HEADING_PICKUP', replaced)).toEqual(['DRIVER_CHANGED']);
    // Sudah di perjalanan: kabar pergantian tidak relevan lagi.
    expect(types('ON_TRIP', replaced)).toEqual(['DRIVER_INFO']);
  });

  it('tanpa driver tidak ada teks driver', () => {
    expect(orderMessages('ASSIGNED', { ...base, driver: null, driverReplaced: false })).toEqual([]);
  });

  it('info dan penggantian menyebut nama, motor, dan plat, tanpa nomor telepon', () => {
    for (const driverReplaced of [false, true]) {
      const [message] = orderMessages('ASSIGNED', { ...withDriver, driverReplaced });
      const text = message?.text ?? '';

      expect(text).toContain('#027');
      expect(text).toContain('Kak Sari');
      expect(text).toContain('Budi Santoso');
      expect(text).toContain('Honda Beat hitam');
      expect(text).toContain('BE 1234 AB');
      expect(text).not.toMatch(/\d{9,}/);
    }
    expect(orderMessages('ASSIGNED', { ...withDriver, driverReplaced: true })[0]?.text).toMatch(
      /diganti/,
    );
  });

  it('status lain tidak berubah', () => {
    expect(types('NEW')).toEqual(['CONFIRMATION']);
    expect(types('CONFIRMED')).toEqual(['CONFIRMATION', 'SEARCHING_DRIVER']);
    expect(types('WAITING_DRIVER')).toEqual(['SEARCHING_DRIVER']);
    expect(types('COMPLETED')).toEqual(['THANKS']);
    expect(types('CANCELLED')).toEqual([]);
  });
});
