import { DriverAccountStatus } from '@prisma/client';

/**
 * Transisi status akun driver (FR-DRV-03).
 *
 * `PENDING_ACTIVATION → LINKED` terjadi di bot saat driver menekan link aktivasi; `LINKED → ACTIVE`
 * oleh OWNER. Kembali ke `PENDING_ACTIVATION` terjadi saat link dibuat ulang (tautan Telegram lama
 * dilepas, FR-DRV-06). `INACTIVE` dan `ON_LEAVE` sudah dikenal aturan ini; endpoint untuk
 * mengaturnya menyusul bila dibutuhkan.
 */
const TRANSITIONS: Readonly<Record<DriverAccountStatus, readonly DriverAccountStatus[]>> = {
  PENDING_ACTIVATION: ['LINKED'],
  LINKED: ['ACTIVE', 'SUSPENDED', 'PENDING_ACTIVATION'],
  ACTIVE: ['SUSPENDED', 'INACTIVE', 'ON_LEAVE', 'PENDING_ACTIVATION'],
  SUSPENDED: ['ACTIVE', 'PENDING_ACTIVATION'],
  INACTIVE: ['ACTIVE', 'PENDING_ACTIVATION'],
  ON_LEAVE: ['ACTIVE', 'SUSPENDED', 'PENDING_ACTIVATION'],
};

/** Satu-satunya tempat yang memutuskan apakah status akun boleh berpindah. */
export function canTransitionAccount(from: DriverAccountStatus, to: DriverAccountStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Hanya driver `ACTIVE` yang boleh memakai tombol bot dan ikut dispatch. */
export function canOperate(status: DriverAccountStatus): boolean {
  return status === 'ACTIVE';
}

/** Pesan bot untuk driver yang belum boleh bekerja (Bahasa Indonesia); `null` bila boleh. */
export function blockedMessage(status: DriverAccountStatus): string | null {
  switch (status) {
    case 'ACTIVE':
      return null;
    case 'LINKED':
      return 'Akun Anda sudah tertaut dan menunggu diaktifkan pengelola.';
    case 'PENDING_ACTIVATION':
      return 'Akun Anda belum tertaut. Minta link aktivasi baru ke pengelola.';
    case 'SUSPENDED':
      return 'Akun Anda sedang ditangguhkan. Hubungi pengelola.';
    case 'ON_LEAVE':
      return 'Akun Anda sedang berstatus cuti. Hubungi pengelola untuk mengaktifkan kembali.';
    case 'INACTIVE':
      return 'Akun Anda tidak aktif. Hubungi pengelola.';
  }
}
