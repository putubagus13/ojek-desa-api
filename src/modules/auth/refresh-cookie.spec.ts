import { REFRESH_COOKIE_PATH, REFRESH_TOKEN_TTL_DAYS } from './auth.constants';
import { clearRefreshCookieOptions, refreshCookieOptions } from './refresh-cookie';

describe('refreshCookieOptions', () => {
  it('httpOnly, SameSite=Strict, dibatasi ke path auth, dan berumur sama dengan refresh token', () => {
    const options = refreshCookieOptions(false);

    expect(options).toMatchObject({
      httpOnly: true,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
  });

  it('Secure hanya di production (HTTP lokal tidak mengirim cookie Secure)', () => {
    expect(refreshCookieOptions(true).secure).toBe(true);
    expect(refreshCookieOptions(false).secure).toBe(false);
  });
});

describe('clearRefreshCookieOptions', () => {
  it('memakai atribut yang sama (path, secure, sameSite) agar browser menghapus cookie yang benar', () => {
    const { maxAge, ...set } = refreshCookieOptions(true);
    void maxAge;

    expect(clearRefreshCookieOptions(true)).toEqual(set);
  });
});
