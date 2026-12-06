import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { localDateKey } from '../orders/order-code';
import { SettingsService } from '../settings/settings.service';
import { CandidateDriver, RankedCandidate, rankCandidates } from './dispatch.ranking';

export type Db = Pick<
  Prisma.TransactionClient,
  'driver' | 'order' | 'zoneNeighbor' | 'dispatchRound'
>;

/** Status order yang membuat driver masih memegang order (NFR-03). */
export const ACTIVE_ORDER_STATUSES = ['ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP'] as const;

export interface ReadyDriver {
  id: string;
  name: string;
  plate: string;
  zoneId: string;
  headingToZone: boolean;
  readySince: Date;
  telegramUserId: bigint;
}

export interface RankingResult {
  ranked: RankedCandidate[];
  /** Driver READY yang sah (tanpa batasan peminat): sumber id Telegram untuk DM. */
  ready: ReadyDriver[];
  /** Semua driver READY yang memenuhi syarat sekarang, bukan hanya yang berminat (untuk aturan luar zona). */
  readyCount: number;
}

/**
 * Menyiapkan data untuk `rankCandidates`: saringan di query (ACTIVE, READY, tertaut, tanpa order aktif,
 * bukan driver yang sudah membatalkan order ini), order hari ini, dan relasi tetangga zona (PRD 7.4).
 */
@Injectable()
export class DispatchCandidatesService {
  constructor(private readonly settings: SettingsService) {}

  /** Driver yang sah menerima order sekarang. */
  async readyDrivers(db: Db, excluded: ReadonlySet<string> = new Set()): Promise<ReadyDriver[]> {
    const rows = await db.driver.findMany({
      where: {
        accountStatus: 'ACTIVE',
        workStatus: 'READY',
        zoneId: { not: null },
        readySince: { not: null },
        telegramUserId: { not: null },
        id: { notIn: [...excluded] },
        orders: { none: { status: { in: [...ACTIVE_ORDER_STATUSES] } } },
      },
      select: {
        id: true,
        name: true,
        plate: true,
        zoneId: true,
        headingToZone: true,
        readySince: true,
        telegramUserId: true,
      },
    });
    return rows.flatMap((row) =>
      row.zoneId && row.readySince && row.telegramUserId !== null
        ? [
            {
              ...row,
              zoneId: row.zoneId,
              readySince: row.readySince,
              telegramUserId: row.telegramUserId,
            },
          ]
        : [],
    );
  }

  /** Driver yang pernah ditetapkan ke order ini lalu mundur: tidak ditawari lagi (ronde ulang). */
  async excludedFor(db: Db, orderId: string): Promise<Set<string>> {
    const rounds = await db.dispatchRound.findMany({
      where: { orderId, winnerDriverId: { not: null } },
      select: { winnerDriverId: true },
    });
    return new Set(rounds.flatMap((round) => (round.winnerDriverId ? [round.winnerDriverId] : [])));
  }

  /**
   * Mengurutkan driver untuk satu order. Dengan `taps`, hanya yang menekan AMBIL yang dinilai (dispatch
   * otomatis); tanpa itu semua driver READY yang sah dinilai (ronde ulang dan saran manual).
   */
  async rank(
    db: Db,
    order: { id: string; pickupZoneId: string },
    taps: ReadonlyMap<string, Date> | null,
    now: Date,
  ): Promise<RankingResult> {
    const ready = await this.readyDrivers(db, await this.excludedFor(db, order.id));
    const considered = taps ? ready.filter((driver) => taps.has(driver.id)) : ready;
    const [counts, zoneNeighbors] = await Promise.all([
      this.ordersToday(
        db,
        considered.map((d) => d.id),
        now,
      ),
      this.zoneNeighbors(db),
    ]);
    const drivers: CandidateDriver[] = considered.map((driver) => ({
      id: driver.id,
      zoneId: driver.zoneId,
      headingToZone: driver.headingToZone,
      ordersToday: counts.get(driver.id) ?? 0,
      readySince: driver.readySince,
      tappedAt: taps?.get(driver.id),
    }));
    return {
      ranked: rankCandidates({ pickupZoneId: order.pickupZoneId, zoneNeighbors, drivers }),
      ready,
      readyCount: ready.length,
    };
  }

  /** Order hari ini (menurut app.timezone) yang ditetapkan ke tiap driver, tidak termasuk yang dibatalkan. */
  private async ordersToday(db: Db, driverIds: string[], now: Date): Promise<Map<string, number>> {
    if (driverIds.length === 0) return new Map();
    const timezone = (await this.settings.getValues())['app.timezone'];
    const grouped = await db.order.groupBy({
      by: ['driverId'],
      where: {
        driverId: { in: driverIds },
        dateKey: localDateKey(now, timezone),
        status: { not: 'CANCELLED' },
      },
      _count: { _all: true },
    });
    return new Map(
      grouped.flatMap((g) => (g.driverId ? [[g.driverId, g._count._all] as const] : [])),
    );
  }

  private async zoneNeighbors(db: Db): Promise<Record<string, string[]>> {
    const edges = await db.zoneNeighbor.findMany({ select: { zoneId: true, neighborId: true } });
    const map: Record<string, string[]> = {};
    for (const edge of edges) (map[edge.zoneId] ??= []).push(edge.neighborId);
    return map;
  }
}
