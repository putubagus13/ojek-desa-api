import { DriverWorkStatus } from '@prisma/client';

/** Urutan di panel: yang siap menerima order paling atas, yang OFF paling bawah. */
const WORK_ORDER: Readonly<Record<DriverWorkStatus, number>> = {
  READY: 0,
  BUSY: 1,
  BREAK: 2,
  UNRESPONSIVE: 3,
  OFF: 4,
};

const nameCollator = new Intl.Collator('id', { sensitivity: 'base' });

interface Sortable {
  name: string;
  workStatus: DriverWorkStatus;
  readySince: Date | null;
}

/**
 * Pembanding panel driver. Sesama READY: yang paling lama menunggu di atas (adil bagi yang sudah
 * lama standby). Sisanya diurutkan nama tanpa membedakan huruf besar kecil.
 */
export function compareLiveDrivers(a: Sortable, b: Sortable): number {
  const byStatus = WORK_ORDER[a.workStatus] - WORK_ORDER[b.workStatus];
  if (byStatus !== 0) return byStatus;
  if (a.workStatus === 'READY' && a.readySince && b.readySince) {
    const byWaiting = a.readySince.getTime() - b.readySince.getTime();
    if (byWaiting !== 0) return byWaiting;
  }
  return nameCollator.compare(a.name, b.name);
}
