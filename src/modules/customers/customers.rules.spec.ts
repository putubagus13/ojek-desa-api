import { phoneSearchTerm } from './customers.rules';

describe('phoneSearchTerm', () => {
  it.each([
    ['0812', '62812'],
    ['0812-3456', '628123456'],
    ['+62 812', '62812'],
    ['62812', '62812'],
    ['812', '62812'],
    ['3456', '3456'],
    ['  0812 34 ', '6281234'],
  ])('mengubah potongan nomor "%s" menjadi pola pencarian "%s"', (input, expected) => {
    expect(phoneSearchTerm(input)).toBe(expected);
  });

  it.each(['', '   ', 'Budi', 'ab', '12'])(
    'bukan potongan nomor yang berguna (%j) → null, dicari sebagai nama saja',
    (input) => {
      expect(phoneSearchTerm(input)).toBeNull();
    },
  );

  it('nama yang berisi angka tidak dianggap nomor', () => {
    expect(phoneSearchTerm('Warung 77')).toBeNull();
  });
});
