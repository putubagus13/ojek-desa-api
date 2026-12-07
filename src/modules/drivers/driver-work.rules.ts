import { DriverWorkStatus } from '@prisma/client';

export type WorkAction =
  | { type: 'GO_ON'; zoneId: string }
  | { type: 'GO_OFF' }
  | { type: 'TAKE_BREAK' }
  | { type: 'MOVE_ZONE'; zoneId: string };

export interface WorkState {
  workStatus: DriverWorkStatus;
  zoneId: string | null;
  readySince: Date | null;
}

export type WorkRefusal = 'BUSY' | 'NOT_READY';

export type WorkResult = { ok: true; next: WorkState } | { ok: false; reason: WorkRefusal };

const refuse = (reason: WorkRefusal): WorkResult => ({ ok: false, reason });
const accept = (next: WorkState): WorkResult => ({ ok: true, next });

/**
 * Aturan status kerja yang digerakkan tombol bot (FR-DRV-04). `BUSY` hanya diubah dispatch, jadi
 * semua tombol ditolak selama driver mengantar order. Mengulang aksi yang sama aman (idempoten):
 * hasilnya sama tanpa mengubah `readySince`, sehingga lama menunggu tidak ter-reset oleh tekan ganda.
 */
export function applyWorkAction(current: WorkState, action: WorkAction, now: Date): WorkResult {
  if (current.workStatus === 'BUSY') return refuse('BUSY');

  switch (action.type) {
    case 'GO_ON':
      return accept({
        workStatus: 'READY',
        zoneId: action.zoneId,
        readySince: current.workStatus === 'READY' ? current.readySince : now,
      });
    case 'MOVE_ZONE':
      if (current.workStatus !== 'READY') return refuse('NOT_READY');
      return accept({
        workStatus: current.workStatus,
        zoneId: action.zoneId,
        readySince: current.readySince,
      });
    case 'TAKE_BREAK':
      if (current.workStatus === 'OFF' || current.workStatus === 'UNRESPONSIVE') {
        return refuse('NOT_READY');
      }
      return accept({ workStatus: 'BREAK', zoneId: current.zoneId, readySince: null });
    case 'GO_OFF':
      return accept({ workStatus: 'OFF', zoneId: null, readySince: null });
  }
}

/** Sudah berapa menit driver `READY` menunggu order; `null` bila tidak sedang menunggu. */
export function waitingMinutes(
  driver: { workStatus: DriverWorkStatus; readySince: Date | null },
  now: Date,
): number | null {
  if (driver.workStatus !== 'READY' || !driver.readySince) return null;
  return Math.max(0, Math.floor((now.getTime() - driver.readySince.getTime()) / 60_000));
}

/**
 * Keadaan driver `BUSY` yang dilepas (order selesai, dibatalkan, atau driver diganti): `READY` di
 * zonanya bila layanan masih buka, selain itu `OFF`. `READY` wajib punya zona (CHECK database), jadi
 * driver tanpa zona dilepas ke `OFF`. Setelah jam tutup driver tidak kembali menunggu order (FR-DRV-08).
 */
export function releasedState(
  zoneId: string | null,
  now: Date,
  serviceOpen: boolean,
): { workStatus: 'READY' | 'OFF'; readySince: Date | null; lastActivityAt: Date } {
  if (zoneId && serviceOpen) return { workStatus: 'READY', readySince: now, lastActivityAt: now };
  return { workStatus: 'OFF', readySince: null, lastActivityAt: now };
}
