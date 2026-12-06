import { DriverAccountStatus } from '@prisma/client';
import { blockedMessage, canOperate, canTransitionAccount } from './driver-account.rules';

const ALL = Object.values(DriverAccountStatus);

describe('canTransitionAccount', () => {
  it.each([
    ['PENDING_ACTIVATION', 'LINKED'],
    ['LINKED', 'ACTIVE'],
    ['LINKED', 'SUSPENDED'],
    ['ACTIVE', 'SUSPENDED'],
    ['SUSPENDED', 'ACTIVE'],
    ['ON_LEAVE', 'ACTIVE'],
    ['INACTIVE', 'ACTIVE'],
    ['ACTIVE', 'PENDING_ACTIVATION'],
    ['SUSPENDED', 'PENDING_ACTIVATION'],
  ] as const)('%s → %s boleh', (from, to) => {
    expect(canTransitionAccount(from, to)).toBe(true);
  });

  it.each([
    ['PENDING_ACTIVATION', 'ACTIVE'],
    ['PENDING_ACTIVATION', 'SUSPENDED'],
    ['LINKED', 'INACTIVE'],
    ['ACTIVE', 'LINKED'],
    ['SUSPENDED', 'LINKED'],
    ['INACTIVE', 'SUSPENDED'],
  ] as const)('%s → %s ditolak', (from, to) => {
    expect(canTransitionAccount(from, to)).toBe(false);
  });

  it('tidak ada status yang berpindah ke dirinya sendiri', () => {
    for (const status of ALL) expect(canTransitionAccount(status, status)).toBe(false);
  });
});

describe('canOperate dan blockedMessage', () => {
  it('hanya ACTIVE yang boleh bekerja dan tidak mendapat pesan penolakan', () => {
    expect(ALL.filter(canOperate)).toEqual(['ACTIVE']);
    expect(blockedMessage('ACTIVE')).toBeNull();
  });

  it.each(ALL.filter((status) => status !== 'ACTIVE'))('%s mendapat pesan penolakan', (status) => {
    expect(blockedMessage(status)).toEqual(expect.any(String));
  });
});
