/** FR-AUTH-06: Kunci Dispatch adalah PIN 6 digit. */
export const DISPATCH_KEY_LENGTH = 6;

/** FR-AUTH-08: 5 kali salah mengunci kunci selama 15 menit. */
export const DISPATCH_KEY_MAX_FAILURES = 5;
export const DISPATCH_KEY_LOCK_MINUTES = 15;

const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1000;

/**
 * PIN yang mudah ditebak ditolak saat diatur: satu angka diulang (`111111`), urutan naik atau turun
 * (`123456`, `987654`), dan pola dua atau tiga angka yang berulang (`121212`, `123123`). Hanya 6 digit
 * yang bisa dicoba penyerang dalam 5 kali percobaan, jadi PIN sepele memang harus dicegah.
 */
export function isWeakPin(pin: string): boolean {
  if (!new RegExp(`^\\d{${DISPATCH_KEY_LENGTH}}$`).test(pin)) return true;
  const digits = [...pin].map(Number);
  const steps = digits.slice(1).map((digit, i) => digit - (digits[i] ?? 0));
  const sameDigit = steps.every((step) => step === 0);
  const sequence = steps.every((step) => step === 1) || steps.every((step) => step === -1);
  const repeated = [2, 3].some(
    (size) => pin === pin.slice(0, size).repeat(DISPATCH_KEY_LENGTH / size),
  );
  return sameDigit || sequence || repeated;
}

export interface DispatchKeyState {
  failCount: number;
  lockedUntil: Date | null;
}

/** Sisa detik kunci terkunci; 0 bila tidak (atau sudah lewat). */
export function lockRemainingSeconds(state: DispatchKeyState, now: Date): number {
  if (!state.lockedUntil) return 0;
  const remaining = state.lockedUntil.getTime() - now.getTime();
  return remaining > 0 ? Math.ceil(remaining / MS_PER_SECOND) : 0;
}

export interface FailureResult {
  state: DispatchKeyState;
  /** Kunci baru saja terkunci oleh kegagalan ini. */
  locked: boolean;
  attemptsLeft: number;
}

/**
 * Mencatat satu PIN yang salah. Pada kegagalan ke-5 kunci terkunci 15 menit dan hitungan diulang
 * dari nol, jadi setelah kunci terbuka pemilik mendapat lima kesempatan lagi, bukan satu.
 */
export function registerFailure(state: DispatchKeyState, now: Date): FailureResult {
  const failCount = state.failCount + 1;
  if (failCount < DISPATCH_KEY_MAX_FAILURES) {
    return {
      state: { failCount, lockedUntil: state.lockedUntil },
      locked: false,
      attemptsLeft: DISPATCH_KEY_MAX_FAILURES - failCount,
    };
  }
  const lockedUntil = new Date(now.getTime() + DISPATCH_KEY_LOCK_MINUTES * MS_PER_MINUTE);
  return { state: { failCount: 0, lockedUntil }, locked: true, attemptsLeft: 0 };
}

/** PIN benar: hitungan kegagalan dan kunci dibersihkan. */
export const registerSuccess = (): DispatchKeyState => ({ failCount: 0, lockedUntil: null });
