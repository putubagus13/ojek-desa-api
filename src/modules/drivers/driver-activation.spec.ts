import {
  ACTIVATION_TTL_HOURS,
  activationExpiry,
  generateActivationCode,
  hashActivationCode,
  looksLikeActivationCode,
} from './driver-activation';

describe('kode aktivasi', () => {
  it('acak, 32 karakter, hanya karakter yang diizinkan parameter /start Telegram', () => {
    const codes = Array.from({ length: 50 }, generateActivationCode);

    expect(new Set(codes).size).toBe(50);
    for (const code of codes) expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('hash stabil, berbeda per kode, dan tidak memuat kodenya', () => {
    const code = generateActivationCode();

    expect(hashActivationCode(code)).toBe(hashActivationCode(code));
    expect(hashActivationCode(code)).not.toBe(hashActivationCode(generateActivationCode()));
    expect(hashActivationCode(code)).not.toContain(code);
    expect(hashActivationCode(code)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('berlaku tepat 24 jam sejak dibuat', () => {
    const now = new Date('2026-12-07T10:00:00Z');

    expect(ACTIVATION_TTL_HOURS).toBe(24);
    expect(activationExpiry(now).toISOString()).toBe('2026-12-08T10:00:00.000Z');
  });

  it.each([
    ['', false],
    ['pendek', false],
    ['a'.repeat(33), false],
    [`${'a'.repeat(31)}!`, false],
    ['a'.repeat(32), true],
  ])('looksLikeActivationCode(%j) = %s', (value, expected) => {
    expect(looksLikeActivationCode(value)).toBe(expected);
  });
});
