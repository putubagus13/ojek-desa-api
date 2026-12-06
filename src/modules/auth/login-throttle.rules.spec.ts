import { LOGIN_LOCK_WINDOW_MINUTES, LOGIN_MAX_FAILED_ATTEMPTS } from './auth.constants';
import { LoginAttempt, evaluateLoginLock, loginAttemptKey } from './login-throttle.rules';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const WINDOW_MS = LOGIN_LOCK_WINDOW_MINUTES * 60 * 1000;
const minutesAgo = (minutes: number): Date => new Date(NOW.getTime() - minutes * 60 * 1000);

const failure = (at: Date): LoginAttempt => ({ at, success: false });
const success = (at: Date): LoginAttempt => ({ at, success: true });
const failuresAt = (...minutes: number[]): LoginAttempt[] =>
  minutes.map((m) => failure(minutesAgo(m)));

describe('evaluateLoginLock', () => {
  it('tidak terkunci tanpa riwayat', () => {
    expect(evaluateLoginLock([], NOW)).toEqual({ locked: false, retryAfterSeconds: 0 });
  });

  it(`tidak terkunci pada ${LOGIN_MAX_FAILED_ATTEMPTS - 1} kegagalan`, () => {
    expect(evaluateLoginLock(failuresAt(5, 4, 3, 2), NOW).locked).toBe(false);
  });

  it(`terkunci pada ${LOGIN_MAX_FAILED_ATTEMPTS} kegagalan dalam jendela`, () => {
    expect(evaluateLoginLock(failuresAt(5, 4, 3, 2, 1), NOW).locked).toBe(true);
  });

  it('retryAfter = sisa waktu sampai kegagalan tertua keluar dari jendela', () => {
    // kegagalan tertua 10 menit lalu → keluar jendela 15 menit dalam 5 menit
    const result = evaluateLoginLock(failuresAt(10, 4, 3, 2, 1), NOW);

    expect(result).toEqual({ locked: true, retryAfterSeconds: 5 * 60 });
  });

  it('mengabaikan kegagalan di luar jendela', () => {
    const attempts = [...failuresAt(60, 40, 20), ...failuresAt(3, 2)];

    expect(evaluateLoginLock(attempts, NOW).locked).toBe(false);
  });

  it('kegagalan tepat di batas jendela sudah tidak dihitung', () => {
    const attempts = [failure(new Date(NOW.getTime() - WINDOW_MS)), ...failuresAt(4, 3, 2, 1)];

    expect(evaluateLoginLock(attempts, NOW).locked).toBe(false);
  });

  it('login berhasil mereset hitungan kegagalan sebelumnya', () => {
    const attempts = [...failuresAt(9, 8, 7, 6), success(minutesAgo(5)), failure(minutesAgo(1))];

    expect(evaluateLoginLock(attempts, NOW).locked).toBe(false);
  });

  it('kegagalan setelah login berhasil tetap dihitung sampai batas', () => {
    const attempts = [success(minutesAgo(9)), ...failuresAt(5, 4, 3, 2, 1)];

    expect(evaluateLoginLock(attempts, NOW).locked).toBe(true);
  });

  it('tidak bergantung pada urutan input', () => {
    const attempts = failuresAt(1, 2, 3, 4, 5);

    expect(evaluateLoginLock(attempts, NOW)).toEqual(
      evaluateLoginLock([...attempts].reverse(), NOW),
    );
  });

  it('retryAfter minimal 1 detik saat terkunci', () => {
    const justInside = new Date(NOW.getTime() - WINDOW_MS + 100);

    const result = evaluateLoginLock([failure(justInside), ...failuresAt(4, 3, 2, 1)], NOW);

    expect(result.locked).toBe(true);
    expect(result.retryAfterSeconds).toBe(1);
  });
});

describe('loginAttemptKey', () => {
  it('stabil untuk input yang sama dan tidak membedakan huruf besar/kecil atau spasi pada username', () => {
    expect(loginAttemptKey(' Budi ', '10.0.0.1')).toBe(loginAttemptKey('budi', '10.0.0.1'));
  });

  it('berbeda untuk IP atau username yang berbeda', () => {
    const base = loginAttemptKey('budi', '10.0.0.1');

    expect(loginAttemptKey('budi', '10.0.0.2')).not.toBe(base);
    expect(loginAttemptKey('sari', '10.0.0.1')).not.toBe(base);
  });

  it('berupa hash heksadesimal yang tidak memuat username mentah', () => {
    const key = loginAttemptKey('budi-rahasia', '10.0.0.1');

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain('budi');
  });

  it('tetap menghasilkan kunci bila IP tidak diketahui', () => {
    expect(loginAttemptKey('budi', undefined)).toMatch(/^[0-9a-f]{64}$/);
  });
});
