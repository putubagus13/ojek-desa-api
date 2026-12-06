import { hashPassword, verifyPassword } from './password-hash';

describe('hashPassword / verifyPassword', () => {
  it('menghasilkan hash argon2id dengan parameter yang dikonfigurasi', async () => {
    const hash = await hashPassword('Sandi-Panjang-123');

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('verifikasi berhasil untuk password yang benar dan gagal untuk yang salah', async () => {
    const hash = await hashPassword('Sandi-Panjang-123');

    await expect(verifyPassword(hash, 'Sandi-Panjang-123')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'Sandi-Panjang-124')).resolves.toBe(false);
  });

  it('hash berbeda untuk password yang sama (salt acak) dan tidak memuat password', async () => {
    const [a, b] = await Promise.all([
      hashPassword('sama-sama-123'),
      hashPassword('sama-sama-123'),
    ]);

    expect(a).not.toBe(b);
    expect(a).not.toContain('sama-sama-123');
  });

  it('mengembalikan false (tidak melempar) untuk hash yang rusak', async () => {
    await expect(verifyPassword('bukan-hash', 'apa-saja')).resolves.toBe(false);
    await expect(verifyPassword('', 'apa-saja')).resolves.toBe(false);
  });
});
