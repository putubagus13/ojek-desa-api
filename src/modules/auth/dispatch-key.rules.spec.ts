import {
  DISPATCH_KEY_LOCK_MINUTES,
  DISPATCH_KEY_MAX_FAILURES,
  isWeakPin,
  lockRemainingSeconds,
  registerFailure,
  registerSuccess,
} from './dispatch-key.rules';

const NOW = new Date('2026-12-07T10:00:00Z');

describe('isWeakPin', () => {
  it.each([
    '000000',
    '111111',
    '999999',
    '123456',
    '234567',
    '456789',
    '987654',
    '654321',
    '121212',
    '123123',
    '454545',
    '789789',
  ])('menolak PIN sepele %s', (pin) => {
    expect(isWeakPin(pin)).toBe(true);
  });

  it.each(['483920', '135790', '120345', '908172', '102938', '112233', '314159'])(
    'menerima PIN %s',
    (pin) => {
      expect(isWeakPin(pin)).toBe(false);
    },
  );

  it.each(['', '12345', '1234567', 'abcdef', '12 456', '１２３４５６'])(
    'menolak bentuk yang bukan 6 digit: %j',
    (pin) => {
      expect(isWeakPin(pin)).toBe(true);
    },
  );
});

describe('lockRemainingSeconds', () => {
  it('0 bila tidak terkunci atau sudah lewat; selebihnya dibulatkan ke atas', () => {
    expect(lockRemainingSeconds({ failCount: 0, lockedUntil: null }, NOW)).toBe(0);
    expect(
      lockRemainingSeconds({ failCount: 0, lockedUntil: new Date(NOW.getTime() - 1) }, NOW),
    ).toBe(0);
    expect(lockRemainingSeconds({ failCount: 0, lockedUntil: NOW }, NOW)).toBe(0);
    expect(
      lockRemainingSeconds({ failCount: 0, lockedUntil: new Date(NOW.getTime() + 1_500) }, NOW),
    ).toBe(2);
    expect(
      lockRemainingSeconds({ failCount: 0, lockedUntil: new Date(NOW.getTime() + 900_000) }, NOW),
    ).toBe(900);
  });
});

describe('registerFailure (FR-AUTH-08)', () => {
  it('kegagalan 1–4 menambah hitungan dan menyisakan percobaan', () => {
    let state = registerSuccess();
    for (let i = 1; i < DISPATCH_KEY_MAX_FAILURES; i += 1) {
      const result = registerFailure(state, NOW);
      expect(result).toMatchObject({ locked: false, attemptsLeft: DISPATCH_KEY_MAX_FAILURES - i });
      expect(result.state.failCount).toBe(i);
      state = result.state;
    }
  });

  it('kegagalan ke-5 mengunci 15 menit dan mengulang hitungan dari nol', () => {
    const result = registerFailure({ failCount: 4, lockedUntil: null }, NOW);

    expect(result).toMatchObject({ locked: true, attemptsLeft: 0 });
    expect(result.state.failCount).toBe(0);
    expect(result.state.lockedUntil?.getTime()).toBe(
      NOW.getTime() + DISPATCH_KEY_LOCK_MINUTES * 60_000,
    );
  });

  it('PIN benar membersihkan hitungan dan kunci', () => {
    expect(registerSuccess()).toEqual({ failCount: 0, lockedUntil: null });
  });
});
