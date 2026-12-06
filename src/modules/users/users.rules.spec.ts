import { Role } from '@prisma/client';
import { findUpdateViolation, normalizePatch } from './users.rules';

const OWNER_ID = 'owner-1';
const target = (role: Role, id = 'u-1'): { id: string; role: Role; isActive: boolean } => ({
  id,
  role,
  isActive: true,
});

describe('findUpdateViolation', () => {
  it('mengizinkan perubahan apa pun pada ADMIN dan COORDINATOR', () => {
    for (const role of [Role.ADMIN, Role.COORDINATOR]) {
      expect(
        findUpdateViolation({
          actorId: OWNER_ID,
          target: target(role),
          patch: { name: 'Baru', role: Role.COORDINATOR, isActive: false, canManualDispatch: true },
        }),
      ).toBeNull();
    }
  });

  it('OWNER tidak boleh menonaktifkan dirinya sendiri (agar tidak terkunci dari sistem)', () => {
    expect(
      findUpdateViolation({
        actorId: OWNER_ID,
        target: target(Role.OWNER, OWNER_ID),
        patch: { isActive: false },
      }),
    ).toBe('CANNOT_DEACTIVATE_SELF');
  });

  it.each([
    ['role', { role: Role.ADMIN }],
    ['isActive', { isActive: false }],
    ['canManualDispatch', { canManualDispatch: true }],
  ])('akun OWNER lain dilindungi: %s tidak bisa diubah lewat API', (_field, patch) => {
    expect(
      findUpdateViolation({ actorId: OWNER_ID, target: target(Role.OWNER, 'owner-2'), patch }),
    ).toBe('OWNER_ACCOUNT_PROTECTED');
  });

  it('OWNER tetap boleh mengubah namanya sendiri', () => {
    const self = target(Role.OWNER, OWNER_ID);

    expect(
      findUpdateViolation({ actorId: OWNER_ID, target: self, patch: { name: 'Pak Bos' } }),
    ).toBeNull();
  });

  it('OWNER mengubah role dirinya sendiri → dilindungi (bukan pesan nonaktifkan diri)', () => {
    expect(
      findUpdateViolation({
        actorId: OWNER_ID,
        target: target(Role.OWNER, OWNER_ID),
        patch: { role: Role.ADMIN },
      }),
    ).toBe('OWNER_ACCOUNT_PROTECTED');
  });
});

describe('normalizePatch', () => {
  it('izin dispatch manual hanya berlaku untuk ADMIN: peran lain dipaksa false', () => {
    expect(normalizePatch(Role.ADMIN, { role: Role.COORDINATOR, canManualDispatch: true })).toEqual(
      {
        role: Role.COORDINATOR,
        canManualDispatch: false,
      },
    );
  });

  it('memindahkan ADMIN ke COORDINATOR otomatis mencabut izin dispatch manual', () => {
    expect(normalizePatch(Role.ADMIN, { role: Role.COORDINATOR })).toEqual({
      role: Role.COORDINATOR,
      canManualDispatch: false,
    });
  });

  it('menyalakan izin pada COORDINATOR (tanpa mengganti peran) tetap false', () => {
    expect(normalizePatch(Role.COORDINATOR, { canManualDispatch: true })).toEqual({
      canManualDispatch: false,
    });
  });

  it('ADMIN boleh diberi dan dicabut izinnya', () => {
    expect(normalizePatch(Role.ADMIN, { canManualDispatch: true })).toEqual({
      canManualDispatch: true,
    });
    expect(normalizePatch(Role.ADMIN, { canManualDispatch: false })).toEqual({
      canManualDispatch: false,
    });
  });

  it('tidak menambah field yang tidak diubah', () => {
    expect(normalizePatch(Role.ADMIN, { name: 'Baru' })).toEqual({ name: 'Baru' });
  });

  it('mengubah peran COORDINATOR ke ADMIN tidak otomatis memberi izin', () => {
    expect(normalizePatch(Role.COORDINATOR, { role: Role.ADMIN })).toEqual({ role: Role.ADMIN });
  });
});
