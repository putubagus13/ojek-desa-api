import { maskPhone, normalizePhone } from './phone';

describe('normalizePhone', () => {
  it.each([
    ['0812-3456-7890', '6281234567890'],
    ['0812 3456 7890', '6281234567890'],
    ['+62 812-3456-7890', '6281234567890'],
    ['+6281234567890', '6281234567890'],
    ['6281234567890', '6281234567890'],
    ['81234567890', '6281234567890'],
    ['(0812) 3456 7890', '6281234567890'],
    ['  0812.3456.7890  ', '6281234567890'],
  ])('menyeragamkan "%s" → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it('membuang angka nol yang salah ketik setelah kode negara (+62 0812…)', () => {
    expect(normalizePhone('+62 0812 3456 7890')).toBe('6281234567890');
    expect(normalizePhone('620812-3456-7890')).toBe('6281234567890');
  });

  it('semua format penulisan nomor yang sama menghasilkan nilai yang sama', () => {
    const forms = [
      '081234567890',
      '+6281234567890',
      '6281234567890',
      '81234567890',
      '0812-3456-7890',
    ];

    expect(new Set(forms.map((form) => normalizePhone(form))).size).toBe(1);
  });

  it.each([
    ['kosong', ''],
    ['hanya spasi', '   '],
    ['bukan angka', 'abcdefghijkl'],
    ['telepon rumah (021)', '021-5551234'],
    ['kode negara lain', '+1 415 555 2671'],
    ['terlalu pendek', '0812345'],
    ['terlalu panjang', '0812345678901234567'],
    ['bukan nomor seluler (awalan 9)', '6291234567890'],
    ['berisi huruf di tengah', '0812-34A6-7890'],
  ])('menolak %s', (_label, input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('menerima nomor seluler terpendek dan terpanjang yang masih wajar', () => {
    expect(normalizePhone('628123456789')).toBe('628123456789'); // 12 digit
    expect(normalizePhone('62812345678')).toBe('62812345678'); // 11 digit
    expect(normalizePhone('6281234567890123')).toBeNull(); // 16 digit
  });
});

describe('maskPhone', () => {
  it('menyisakan awalan dan 3 digit terakhir: 62812****789', () => {
    expect(maskPhone('6281234567789')).toBe('62812****789');
  });

  it('menyamarkan penuh nilai yang terlalu pendek untuk dipotong aman', () => {
    expect(maskPhone('123456')).toBe('****');
    expect(maskPhone('')).toBe('****');
  });

  it('tidak pernah mengembalikan nomor utuh', () => {
    const phone = '6281234567890';

    expect(maskPhone(phone)).not.toBe(phone);
    expect(maskPhone(phone)).not.toContain('3456');
  });
});
