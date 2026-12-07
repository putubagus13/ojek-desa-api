import { REDACTED, redactSensitive } from './redact';

describe('redactSensitive', () => {
  it.each([
    'password',
    'newPassword',
    'passwordHash',
    'pin',
    'refreshToken',
    'accessToken',
    'dispatchKeyHash',
  ])('menyensor field sensitif "%s"', (key) => {
    expect(redactSensitive({ [key]: 'rahasia', name: 'Budi' })).toEqual({
      [key]: REDACTED,
      name: 'Budi',
    });
  });

  it('menyensor PIN Kunci Dispatch dalam bentuk pin, newPin, dan currentPin', () => {
    expect(
      redactSensitive({ pin: '483920', newPin: '135790', currentPin: '246801', note: 'ok' }),
    ).toEqual({
      pin: '[REDACTED]',
      newPin: '[REDACTED]',
      currentPin: '[REDACTED]',
      note: 'ok',
    });
  });

  it('tidak menyensor field biasa yang kebetulan mengandung huruf "pin"', () => {
    expect(redactSensitive({ shippingNote: 'depan', spinner: 1 })).toEqual({
      shippingNote: 'depan',
      spinner: 1,
    });
  });

  it('menyensor secara rekursif pada objek bersarang dan array', () => {
    const result = redactSensitive({ user: { password: 'x' }, list: [{ token: 'y' }, 'aman'] });

    expect(result).toEqual({ user: { password: REDACTED }, list: [{ token: REDACTED }, 'aman'] });
  });

  it('tidak mengubah objek asli', () => {
    const input = { password: 'x' };

    redactSensitive(input);

    expect(input.password).toBe('x');
  });

  it('nomor telepon disamarkan sebagian, bukan dibuang, agar audit masih bisa ditelusuri', () => {
    expect(redactSensitive({ phone: '6281234567789', customerPhone: '6281234567789' })).toEqual({
      phone: '62812****789',
      customerPhone: '62812****789',
    });
  });

  it('nomor telepon bersarang dan bukan string tersensor penuh', () => {
    expect(redactSensitive({ customer: { phone: '6281234567789', name: 'Sari' } })).toEqual({
      customer: { phone: '62812****789', name: 'Sari' },
    });
    expect(redactSensitive({ phone: 6281234567789 })).toEqual({ phone: REDACTED });
  });

  it('alamat bebas ketik customer tidak dicatat', () => {
    expect(
      redactSensitive({ pickup: { text: 'Jl. Mawar 5, rumah cat hijau' }, note: 'depan masjid' }),
    ).toEqual({
      pickup: { text: REDACTED },
      note: 'depan masjid',
    });
  });

  it('memotong string yang sangat panjang agar audit tetap ringkas', () => {
    const result = redactSensitive({ note: 'a'.repeat(5000) }) as { note: string };

    expect(result.note.length).toBeLessThan(1000);
    expect(result.note.endsWith('…')).toBe(true);
  });

  it('membatasi kedalaman agar objek berputar/sangat dalam tidak membuat loop', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(() => redactSensitive(circular)).not.toThrow();
  });

  it('meneruskan nilai primitif dan null apa adanya', () => {
    expect(redactSensitive(null)).toBeNull();
    expect(redactSensitive(5)).toBe(5);
    expect(redactSensitive(undefined)).toBeUndefined();
    expect(redactSensitive(true)).toBe(true);
  });
});
