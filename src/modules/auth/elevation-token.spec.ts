import {
  ELEVATION_SCOPE,
  ElevationClaims,
  checkElevationBinding,
  elevationSecret,
  keyFingerprint,
  parseElevationClaims,
} from './elevation-token';

const HASH = '$argon2id$v=19$m=19456,t=2,p=1$abc$def';
const claims: ElevationClaims = {
  sub: 'u1',
  scope: ELEVATION_SCOPE,
  jti: 'e1',
  kf: keyFingerprint(HASH),
  exp: 9_999_999_999,
};

describe('elevationSecret', () => {
  it('memakai secret eksplisit bila ada', () => {
    expect(
      elevationSecret('akses-akses-akses-akses-akses-aa', 'rahasia-elevation-0123456789-xyz'),
    ).toBe('rahasia-elevation-0123456789-xyz');
  });

  it('tanpa secret eksplisit: turunan yang stabil, berbeda dari secret access, dan berbeda per secret access', () => {
    const a = elevationSecret('akses-akses-akses-akses-akses-aa', undefined);
    const b = elevationSecret('akses-akses-akses-akses-akses-bb', undefined);

    expect(a).toBe(elevationSecret('akses-akses-akses-akses-akses-aa', undefined));
    expect(a).not.toBe('akses-akses-akses-akses-akses-aa');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('keyFingerprint', () => {
  it('stabil, 16 karakter hex, berbeda untuk hash berbeda, dan tidak memuat hash-nya', () => {
    expect(keyFingerprint(HASH)).toBe(keyFingerprint(HASH));
    expect(keyFingerprint(HASH)).toMatch(/^[0-9a-f]{16}$/);
    expect(keyFingerprint(HASH)).not.toBe(keyFingerprint(`${HASH}x`));
    expect(HASH).not.toContain(keyFingerprint(HASH));
  });
});

describe('parseElevationClaims', () => {
  it('menerima klaim yang lengkap', () => {
    expect(parseElevationClaims(claims)).toEqual(claims);
  });

  it.each([
    ['scope lain', { ...claims, scope: 'admin:all' }],
    ['tanpa jti', { ...claims, jti: undefined }],
    ['sidik jari salah panjang', { ...claims, kf: 'abc' }],
    ['tanpa exp', { ...claims, exp: undefined }],
    ['bukan objek', 'teks'],
    ['null', null],
  ])('menolak %s', (_label, payload) => {
    expect(parseElevationClaims(payload)).toBeNull();
  });
});

describe('checkElevationBinding', () => {
  it('OK untuk pemilik dengan PIN yang sama', () => {
    expect(checkElevationBinding(claims, { id: 'u1', dispatchKeyHash: HASH })).toBe('OK');
  });

  it('WRONG_USER bila dipakai akun lain', () => {
    expect(checkElevationBinding(claims, { id: 'u2', dispatchKeyHash: HASH })).toBe('WRONG_USER');
  });

  it('KEY_CHANGED bila PIN diganti atau dihapus', () => {
    expect(checkElevationBinding(claims, { id: 'u1', dispatchKeyHash: `${HASH}baru` })).toBe(
      'KEY_CHANGED',
    );
    expect(checkElevationBinding(claims, { id: 'u1', dispatchKeyHash: null })).toBe('KEY_CHANGED');
  });
});
