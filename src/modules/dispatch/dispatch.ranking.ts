export interface CandidateDriver {
  id: string;
  zoneId: string;
  /** Driver sedang menuju zonanya (belum sampai): dihitung sebagai tetangga, bukan "di zona". */
  headingToZone: boolean;
  /** Order hari ini (menurut app.timezone) yang sudah ditetapkan ke driver ini. */
  ordersToday: number;
  readySince: Date;
  /** Kapan menekan AMBIL; hanya ada di mode otomatis. */
  tappedAt?: Date;
}

export type ZoneDistance = 0 | 1 | 2;

export interface RankedCandidate extends CandidateDriver {
  zoneDistance: ZoneDistance;
  /** 1 = pemenang. */
  rank: number;
}

export interface RankInput {
  pickupZoneId: string;
  /** Zona → daftar zona tetangganya (relasi dua arah, lihat zones.rules). */
  zoneNeighbors: Readonly<Record<string, readonly string[]>>;
  drivers: readonly CandidateDriver[];
}

/**
 * Jarak zona driver ke zona jemput: 0 = zona sama, 1 = tetangga, 2 = lainnya. Driver yang sedang
 * menuju zona jemput belum benar-benar di sana, jadi dihitung tetangga (PRD 7.4).
 */
export function zoneDistance(
  driver: Pick<CandidateDriver, 'zoneId' | 'headingToZone'>,
  pickupZoneId: string,
  zoneNeighbors: RankInput['zoneNeighbors'],
): ZoneDistance {
  if (driver.zoneId === pickupZoneId) return driver.headingToZone ? 1 : 0;
  return zoneNeighbors[pickupZoneId]?.includes(driver.zoneId) ? 1 : 2;
}

const time = (date: Date | undefined): number => date?.getTime() ?? Number.POSITIVE_INFINITY;

/** Pembanding PRD 7.4: zona → order hari ini (menaik) → lama menunggu → waktu tap. `id` memutus seri agar hasil stabil. */
function compare(a: RankedCandidate, b: RankedCandidate): number {
  return (
    a.zoneDistance - b.zoneDistance ||
    a.ordersToday - b.ordersToday ||
    a.readySince.getTime() - b.readySince.getTime() ||
    time(a.tappedAt) - time(b.tappedAt) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Mengurutkan kandidat. Saringan (ACTIVE, READY, tanpa order aktif, kecukupan driver luar zona) sudah
 * dilakukan sebelum fungsi ini; di sini hanya mengurutkan, sehingga mudah diuji dan sama persis
 * untuk dispatch otomatis maupun saran manual.
 */
export function rankCandidates(input: RankInput): RankedCandidate[] {
  return input.drivers
    .map((driver) => ({
      ...driver,
      zoneDistance: zoneDistance(driver, input.pickupZoneId, input.zoneNeighbors),
      rank: 0,
    }))
    .sort(compare)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

export type LossReason = 'LOST_ZONE' | 'LOST_ORDERS' | 'LOST_WAIT' | 'LOST_TIME';

/** Kriteria pertama yang membuat `loser` kalah dari `winner`; dipakai untuk pesan yang jujur kepada driver. */
export function lossReason(winner: RankedCandidate, loser: RankedCandidate): LossReason {
  if (winner.zoneDistance !== loser.zoneDistance) return 'LOST_ZONE';
  if (winner.ordersToday !== loser.ordersToday) return 'LOST_ORDERS';
  if (winner.readySince.getTime() !== loser.readySince.getTime()) return 'LOST_WAIT';
  return 'LOST_TIME';
}
