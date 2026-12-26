import { GEOCODE_TEXT_MAX_LENGTH } from './locations.constants';
import { formatGeocodeText } from './geocode-text';

describe('formatGeocodeText', () => {
  it('menyambung jalan, desa, dan kabupaten dengan koma', () => {
    expect(
      formatGeocodeText({
        name: 'Jalan Raya Karang Anyar',
        city: 'Karang Anyar',
        county: 'Lampung Timur',
      }),
    ).toBe('Jalan Raya Karang Anyar, Karang Anyar, Lampung Timur');
  });

  it('tidak menggandakan bagian yang sama berurutan (nama sama dengan desa)', () => {
    expect(
      formatGeocodeText({ name: 'Karang Anyar', city: 'Karang Anyar', county: 'Lampung Timur' }),
    ).toBe('Karang Anyar, Lampung Timur');
  });

  it('melewati bagian yang tidak ada', () => {
    expect(formatGeocodeText({ city: 'Karang Anyar', county: 'Lampung Timur' })).toBe(
      'Karang Anyar, Lampung Timur',
    );
  });

  it('membuang spasi di tepi tiap bagian', () => {
    expect(formatGeocodeText({ name: '  Jalan Mawar ', city: ' Sukamaju ' })).toBe(
      'Jalan Mawar, Sukamaju',
    );
  });

  it.each([
    ['tanpa properti', undefined],
    ['semua bagian kosong', { name: '', city: '   ' }],
  ])('mengembalikan null %s', (_name, properties) => {
    expect(formatGeocodeText(properties)).toBeNull();
  });

  it('memotong hasil ke batas teks order', () => {
    const text = formatGeocodeText({ name: 'A'.repeat(GEOCODE_TEXT_MAX_LENGTH + 50) });

    expect(text).toHaveLength(GEOCODE_TEXT_MAX_LENGTH);
  });

  it('tidak menyisakan koma di ujung bila pemotongan jatuh sesudahnya', () => {
    const text = formatGeocodeText({
      name: 'A'.repeat(GEOCODE_TEXT_MAX_LENGTH - 2),
      city: 'Kota',
    });

    expect(text).toBe('A'.repeat(GEOCODE_TEXT_MAX_LENGTH - 2));
  });
});
