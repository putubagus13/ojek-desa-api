import { ExecutionContext, ForbiddenException, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { Public } from '../decorators/public.decorator';
import { Roles } from '../decorators/roles.decorator';
import { AuthenticatedUser } from '../types/authenticated-user';
import { RolesGuard } from './roles.guard';

class OwnerOnlyController {
  @Roles(Role.OWNER)
  handler(): void {}
}

class AdminOrOwnerController {
  @Roles(Role.OWNER, Role.ADMIN)
  handler(): void {}
}

class UndeclaredController {
  handler(): void {}
}

class PublicController {
  @Public()
  handler(): void {}
}

@Roles(Role.OWNER)
class ClassLevelController {
  handler(): void {}

  @Roles(Role.ADMIN)
  override(): void {}
}

const userWith = (role: Role): AuthenticatedUser => ({
  id: 'u1',
  username: 'budi',
  name: 'Budi',
  role,
  canManualDispatch: false,
});

function check(
  controller: new () => object,
  user: AuthenticatedUser | undefined,
  handlerName = 'handler',
): boolean {
  const handler = (controller.prototype as Record<string, () => void>)[handlerName];
  const context = {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;

  return new RolesGuard(new Reflector()).canActivate(context);
}

describe('RolesGuard', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('mengizinkan peran yang tercantum di @Roles()', () => {
    expect(check(OwnerOnlyController, userWith(Role.OWNER))).toBe(true);
    expect(check(AdminOrOwnerController, userWith(Role.ADMIN))).toBe(true);
  });

  it('menolak peran yang tidak tercantum dengan 403 FORBIDDEN_ROLE', () => {
    let thrown: unknown;
    try {
      check(OwnerOnlyController, userWith(Role.ADMIN));
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ForbiddenException);
    expect((thrown as ForbiddenException).getResponse()).toMatchObject({ code: 'FORBIDDEN_ROLE' });
  });

  it('menolak COORDINATOR di endpoint ADMIN/OWNER', () => {
    expect(() => check(AdminOrOwnerController, userWith(Role.COORDINATOR))).toThrow(
      ForbiddenException,
    );
  });

  it('fail-closed: endpoint tanpa @Roles() dan tanpa @Public() ditolak untuk semua peran', () => {
    for (const role of [Role.OWNER, Role.ADMIN, Role.COORDINATOR]) {
      expect(() => check(UndeclaredController, userWith(role))).toThrow(ForbiddenException);
    }
  });

  it('mencatat peringatan untuk endpoint yang lupa mendeklarasikan akses', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    expect(() => check(UndeclaredController, userWith(Role.OWNER))).toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('melewatkan endpoint @Public() tanpa memeriksa user', () => {
    expect(check(PublicController, undefined)).toBe(true);
  });

  it('menolak bila tidak ada user pada request (guard login tidak terpasang)', () => {
    expect(() => check(OwnerOnlyController, undefined)).toThrow(ForbiddenException);
  });

  it('@Roles() pada method menimpa @Roles() pada class', () => {
    expect(check(ClassLevelController, userWith(Role.OWNER))).toBe(true);
    expect(check(ClassLevelController, userWith(Role.ADMIN), 'override')).toBe(true);
    expect(() => check(ClassLevelController, userWith(Role.OWNER), 'override')).toThrow(
      ForbiddenException,
    );
  });
});
