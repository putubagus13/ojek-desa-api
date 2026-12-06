import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RequireActiveShift } from '../decorators/require-active-shift.decorator';
import { AuthenticatedUser } from '../types/authenticated-user';
import { ActiveShiftGuard } from './active-shift.guard';

class OpenController {
  handler(): void {}
}

class ShiftGatedController {
  @RequireActiveShift()
  handler(): void {}
}

const userWith = (role: Role): AuthenticatedUser => ({
  id: 'u1',
  username: 'budi',
  name: 'Budi',
  role,
  canManualDispatch: false,
});

function setup(hasActiveShift: boolean): {
  run: (controller: new () => object, user: AuthenticatedUser | undefined) => Promise<boolean>;
  findFirst: jest.Mock;
} {
  const findFirst = jest.fn().mockResolvedValue(hasActiveShift ? { id: 's1' } : null);
  const prisma = { adminShift: { findFirst } } as unknown as PrismaService;
  const guard = new ActiveShiftGuard(new Reflector(), prisma);

  const run = (
    controller: new () => object,
    user: AuthenticatedUser | undefined,
  ): Promise<boolean> => {
    const handler = (controller.prototype as Record<string, () => void>).handler;
    const context = {
      getClass: () => controller,
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
    return guard.canActivate(context);
  };
  return { run, findFirst };
}

describe('ActiveShiftGuard', () => {
  it('endpoint tanpa @RequireActiveShift() lolos tanpa menyentuh database', async () => {
    const { run, findFirst } = setup(false);

    await expect(run(OpenController, userWith(Role.ADMIN))).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('ADMIN dengan shift aktif miliknya lolos; query dibatasi ke userId-nya sendiri', async () => {
    const { run, findFirst } = setup(true);

    await expect(run(ShiftGatedController, userWith(Role.ADMIN))).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', endedAt: null } }),
    );
  });

  it('ADMIN tanpa shift aktif ditolak 403 ACTIVE_SHIFT_REQUIRED', async () => {
    const { run } = setup(false);

    let thrown: unknown;
    await run(ShiftGatedController, userWith(Role.ADMIN)).catch((error: unknown) => {
      thrown = error;
    });

    expect(thrown).toBeInstanceOf(ForbiddenException);
    expect((thrown as ForbiddenException).getResponse()).toMatchObject({
      code: 'ACTIVE_SHIFT_REQUIRED',
    });
  });

  it('OWNER lolos tanpa perlu shift, dan tanpa query database', async () => {
    const { run, findFirst } = setup(false);

    await expect(run(ShiftGatedController, userWith(Role.OWNER))).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('COORDINATOR ditolak walau (hipotetis) ada shift atas namanya', async () => {
    const { run } = setup(true);

    await expect(run(ShiftGatedController, userWith(Role.COORDINATOR))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('fail-closed bila tidak ada user pada request', async () => {
    const { run } = setup(true);

    await expect(run(ShiftGatedController, undefined)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
