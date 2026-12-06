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
