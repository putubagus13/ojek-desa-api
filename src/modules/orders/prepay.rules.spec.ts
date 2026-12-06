import { isPrepayRequired } from './prepay.rules';

const base = {
  service: 'TITIP' as const,
  estPurchase: 50_000,
  customerMustPrepay: false,
  talanganLimit: 100_000,
};

describe('isPrepayRequired (FR-ORD-05)', () => {
  it('TITIP dengan perkiraan belanja di atas batas talangan wajib transfer', () => {
    expect(isPrepayRequired({ ...base, estPurchase: 100_001 })).toBe(true);
  });

  it('tepat di batas talangan masih boleh ditalangi (hanya "lebih dari" yang wajib transfer)', () => {
    expect(isPrepayRequired({ ...base, estPurchase: 100_000 })).toBe(false);
  });

  it('TITIP di bawah batas dan customer biasa tidak wajib transfer', () => {
    expect(isPrepayRequired(base)).toBe(false);
  });

  it('customer bertanda mustPrepay wajib transfer untuk TITIP berapa pun belanjanya', () => {
    expect(isPrepayRequired({ ...base, customerMustPrepay: true })).toBe(true);
    expect(isPrepayRequired({ ...base, customerMustPrepay: true, estPurchase: null })).toBe(true);
  });

  it('TITIP tanpa perkiraan belanja dan customer biasa tidak wajib transfer', () => {
    expect(isPrepayRequired({ ...base, estPurchase: null })).toBe(false);
  });

  it.each(['OJEK', 'ANTAR', 'MAKAN', 'SEKOLAH'] as const)(
    'layanan %s tidak melibatkan talangan, jadi tidak pernah wajib transfer',
    (service) => {
      expect(
        isPrepayRequired({ ...base, service, customerMustPrepay: true, estPurchase: 999_999 }),
      ).toBe(false);
    },
  );

  it('mengikuti batas talangan yang diubah di pengaturan', () => {
    expect(isPrepayRequired({ ...base, estPurchase: 120_000, talanganLimit: 150_000 })).toBe(false);
    expect(isPrepayRequired({ ...base, estPurchase: 120_000, talanganLimit: 100_000 })).toBe(true);
  });
});
