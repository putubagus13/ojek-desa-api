import { Role } from '@prisma/client';
import { canUseManualDispatch } from './permissions.rules';

describe('canUseManualDispatch', () => {
  it('OWNER selalu boleh (dengan Kunci Dispatch), tanpa perlu izin', () => {
    expect(canUseManualDispatch({ role: Role.OWNER, canManualDispatch: false })).toBe(true);
  });

  it('ADMIN hanya boleh bila diberi izin canManualDispatch', () => {
    expect(canUseManualDispatch({ role: Role.ADMIN, canManualDispatch: true })).toBe(true);
    expect(canUseManualDispatch({ role: Role.ADMIN, canManualDispatch: false })).toBe(false);
  });

  it('COORDINATOR tidak pernah boleh, walau flag-nya menyala', () => {
    expect(canUseManualDispatch({ role: Role.COORDINATOR, canManualDispatch: true })).toBe(false);
  });
});
