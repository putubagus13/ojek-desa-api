import {
  OrderEditable,
  changedFields,
  nextPrepaidConfirmed,
  requiresReconfirmation,
} from './order-edit.rules';

const base: OrderEditable = {
  service: 'TITIP',
  pickupText: 'Pasar',
  dropText: 'Rumah',
  distanceMeters: 3_000,
  fare: 10_000,
  scheduledAt: new Date('2026-12-08T03:00:00Z'),
  estPurchase: 50_000,
  note: null,
  prepayRequired: false,
  prepaidConfirmed: false,
  pickupLat: null,
  pickupLng: null,
  dropLat: null,
  dropLng: null,
};
const edit = (patch: Partial<OrderEditable>): OrderEditable => ({ ...base, ...patch });

describe('changedFields', () => {
  it('kosong bila tidak ada yang berubah (tanggal dibandingkan menurut nilainya)', () => {
    expect(changedFields(base, edit({ scheduledAt: new Date('2026-12-08T03:00:00Z') }))).toEqual(
      [],
    );
  });

  it('menyebut tiap bagian yang berubah dengan label Indonesia, urut tetap', () => {
    const after = edit({
      fare: 12_000,
      distanceMeters: 4_000,
      note: 'Lewat gang',
      scheduledAt: null,
    });

    expect(changedFields(base, after)).toEqual(['jarak', 'tarif', 'jadwal', 'catatan']);
  });

  it('koordinat berubah di beberapa kunci → label "titik peta" hanya sekali', () => {
    const after = edit({ pickupLat: -5.23, pickupLng: 105.82, dropLng: 105.9 });

    expect(changedFields(base, after)).toEqual(['titik peta']);
  });

  it('"titik peta" mengikuti urutan label tetap: sesudah jemput/tujuan, sebelum jarak', () => {
    const after = edit({
      note: 'Lewat gang',
      dropLat: -5.2,
      dropLng: 105.8,
      distanceMeters: 4_000,
      dropText: 'Pelabuhan',
    });

    expect(changedFields(base, after)).toEqual(['tujuan', 'titik peta', 'jarak', 'catatan']);
  });
});

describe('requiresReconfirmation: koordinat', () => {
  it('hanya koordinat berubah → tidak perlu konfirmasi ulang (customer tidak melihat koordinat)', () => {
    expect(requiresReconfirmation(base, edit({ pickupLat: -5.23, pickupLng: 105.82 }))).toBe(false);
  });
});

describe('requiresReconfirmation', () => {
  it.each([
    ['layanan', { service: 'OJEK' as const }],
    ['jemput', { pickupText: 'Balai desa' }],
    ['tujuan', { dropText: 'Pelabuhan' }],
    ['jarak', { distanceMeters: 3_500 }],
    ['tarif', { fare: 11_000 }],
    ['jadwal', { scheduledAt: null }],
  ])('%s berubah → konfirmasi ulang', (_label, patch) => {
    expect(requiresReconfirmation(base, edit(patch))).toBe(true);
  });

  it.each([
    ['catatan', { note: 'Bawa kantong' }],
    ['perkiraan belanja', { estPurchase: 60_000 }],
  ])('%s saja berubah → tetap terkonfirmasi', (_label, patch) => {
    expect(requiresReconfirmation(base, edit(patch))).toBe(false);
  });

  it('perubahan yang membuat order terkunci → konfirmasi ulang', () => {
    expect(requiresReconfirmation(base, edit({ prepayRequired: true }))).toBe(true);
  });

  it('sudah terkunci sebelumnya dan tetap terkunci → bukan alasan konfirmasi ulang', () => {
    const locked = edit({ prepayRequired: true });

    expect(requiresReconfirmation(locked, edit({ prepayRequired: true, note: 'x' }))).toBe(false);
  });
});

describe('nextPrepaidConfirmed', () => {
  const paid = edit({ prepayRequired: true, prepaidConfirmed: true });

  it('tetap terkonfirmasi bila perkiraan belanja tidak berubah', () => {
    expect(nextPrepaidConfirmed(paid, edit({ prepayRequired: true, note: 'x' }))).toBe(true);
  });

  it('di-reset bila perkiraan belanja berubah', () => {
    expect(nextPrepaidConfirmed(paid, edit({ prepayRequired: true, estPurchase: 200_000 }))).toBe(
      false,
    );
  });

  it('di-reset bila transfer tidak lagi wajib', () => {
    expect(nextPrepaidConfirmed(paid, edit({ prepayRequired: false }))).toBe(false);
  });

  it('belum pernah dikonfirmasi tidak menjadi terkonfirmasi sendiri', () => {
    expect(
      nextPrepaidConfirmed(edit({ prepayRequired: true }), edit({ prepayRequired: true })),
    ).toBe(false);
  });
});
