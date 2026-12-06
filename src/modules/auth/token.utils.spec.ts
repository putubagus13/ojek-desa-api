import { REFRESH_TOKEN_TTL_DAYS } from './auth.constants';
import { generateRefreshToken, hashToken, refreshTokenExpiry } from './token.utils';

describe('generateRefreshToken', () => {
  it('menghasilkan string URL-safe dengan entropi 256 bit', () => {
    const token = generateRefreshToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('selalu berbeda setiap dipanggil', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateRefreshToken()));

    expect(tokens.size).toBe(50);
  });
});

describe('hashToken', () => {
  it('deterministik dan berupa SHA-256 heksadesimal', () => {
    expect(hashToken('abc')).toBe(hashToken('abc'));
    expect(hashToken('abc')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('berbeda untuk token berbeda dan tidak memuat token aslinya', () => {
    expect(hashToken('abc')).not.toBe(hashToken('abd'));
    expect(hashToken('token-rahasia')).not.toContain('token-rahasia');
  });
});

describe('refreshTokenExpiry', () => {
  it(`jatuh tempo ${REFRESH_TOKEN_TTL_DAYS} hari setelah waktu yang diberikan`, () => {
    const now = new Date('2026-12-06T10:00:00.000Z');

    expect(refreshTokenExpiry(now)).toEqual(new Date('2026-12-13T10:00:00.000Z'));
  });
});
