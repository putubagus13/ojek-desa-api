import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LandmarkDistance, Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import { ROUTING_MAX_POINTS } from '../routing/routing.constants';
import { RoutingService } from '../routing/routing.service';
import {
  CorrectDistanceBody,
  DistanceItem,
  ListDistancesQuery,
  RecomputeResult,
} from './dto/distances.dto';
import { pairKey, planDistanceUpdates, sameLandmarks } from './distances.rules';

/** Kunci advisory lock agar dua hitung ulang tidak saling menimpa hasil di tengah penulisan. */
const RECOMPUTE_LOCK_KEY = 4_201;
/** Menulis hingga ~10.000 pasangan lebih lama dari batas transaksi bawaan Prisma (5 detik). */
const RECOMPUTE_TX_TIMEOUT_MS = 30_000;

const toItem = (row: LandmarkDistance): DistanceItem => ({
  fromId: row.fromId,
  toId: row.toId,
  meters: row.meters,
  isManual: row.isManual,
  updatedAt: row.updatedAt.toISOString(),
});

const landmarkNotFound = (): NotFoundException =>
  new NotFoundException({
    code: ERROR_CODES.LANDMARK_NOT_FOUND,
    message: 'Patokan tidak ditemukan',
  });

export interface RouteDistance {
  meters: number;
  pickup: { id: string; name: string };
  drop: { id: string; name: string };
}

@Injectable()
export class DistancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingService,
    private readonly auditContext: AuditContext,
  ) {}

  async list(query: ListDistancesQuery): Promise<DistanceItem[]> {
    const rows = await this.prisma.landmarkDistance.findMany({
      where: { fromId: query.fromId, toId: query.toId },
      orderBy: [{ fromId: 'asc' }, { toId: 'asc' }],
    });
    return rows.map(toItem);
  }

  /**
   * Menghitung ulang jarak semua pasangan patokan lewat layanan routing (FR-MST-03). Pasangan
   * yang dikoreksi manual dipertahankan (FR-MST-04). Panggilan ke layanan luar dilakukan di luar
   * transaksi; hasilnya hanya disimpan bila daftar patokan tidak berubah selama menunggu.
   */
  async recompute(): Promise<RecomputeResult> {
    const landmarks = await this.snapshotLandmarks(this.prisma);
    if (landmarks.length < 2) return { computed: 0, skippedManual: 0, unreachable: [] };
    if (landmarks.length > ROUTING_MAX_POINTS) {
      throw new BadRequestException({
        code: ERROR_CODES.TOO_MANY_LANDMARKS,
        message: `Jumlah patokan melebihi batas hitung otomatis (${ROUTING_MAX_POINTS}). Kurangi patokan atau isi jarak manual.`,
      });
    }
    const matrix = await this.routing.distanceMatrix(landmarks);

    return this.prisma.$transaction((tx) => this.replaceAutoDistances(tx, landmarks, matrix), {
      timeout: RECOMPUTE_TX_TIMEOUT_MS,
    });
  }

  /** Koreksi manual (FR-MST-04): bernilai tetap, tidak tertimpa hitung ulang. */
  async correct(input: CorrectDistanceBody): Promise<DistanceItem[]> {
    const pairs = [{ fromId: input.fromId, toId: input.toId }];
    if (input.bothDirections) pairs.push({ fromId: input.toId, toId: input.fromId });

    return this.prisma.$transaction(async (tx) => {
      const found = await tx.landmark.count({ where: { id: { in: [input.fromId, input.toId] } } });
      if (found !== 2) throw landmarkNotFound();

      const before = await tx.landmarkDistance.findMany({ where: { OR: pairs } });
      this.auditContext.setBefore(before.map(toItem));
      const rows: LandmarkDistance[] = [];
      for (const pair of pairs) {
        rows.push(
          await tx.landmarkDistance.upsert({
            where: { fromId_toId: pair },
            create: { ...pair, meters: input.meters, isManual: true },
            update: { meters: input.meters, isManual: true },
          }),
        );
      }
      return rows.map(toItem);
    });
  }

  /**
   * Patokan beserta zona dan koordinatnya; dipakai order untuk menyimpan snapshot nama dan zona,
   * dan jarak otomatis untuk koordinat patokan.
   */
  async findLandmark(
    id: string,
  ): Promise<{ id: string; name: string; zoneId: string; lat: number; lng: number }> {
    const landmark = await this.prisma.landmark.findUnique({
      where: { id },
      select: { id: true, name: true, zoneId: true, lat: true, lng: true },
    });
    if (!landmark) throw landmarkNotFound();
    return landmark;
  }

  /**
   * Jarak rute dari patokan jemput ke patokan tujuan untuk quote tarif. Patokan yang sama berjarak 0.
   * @throws ConflictException `DISTANCE_NOT_AVAILABLE` bila pasangan belum dihitung maupun diisi manual.
   */
  async routeBetween(pickupId: string, dropId: string): Promise<RouteDistance> {
    const landmarks = await this.prisma.landmark.findMany({
      where: { id: { in: [pickupId, dropId] } },
      select: { id: true, name: true },
    });
    const pickup = landmarks.find((landmark) => landmark.id === pickupId);
    const drop = landmarks.find((landmark) => landmark.id === dropId);
    if (!pickup || !drop) throw landmarkNotFound();
    if (pickupId === dropId) return { meters: 0, pickup, drop };

    const row = await this.prisma.landmarkDistance.findUnique({
      where: { fromId_toId: { fromId: pickupId, toId: dropId } },
    });
    if (!row) {
      throw new ConflictException({
        code: ERROR_CODES.DISTANCE_NOT_AVAILABLE,
        message: `Jarak ${pickup.name} → ${drop.name} belum tersedia. Hitung ulang jarak atau isi manual.`,
      });
    }
    return { meters: row.meters, pickup, drop };
  }

  /** Bagian transaksi hitung ulang: mengganti semua baris otomatis dengan hasil terbaru. */
  private async replaceAutoDistances(
    tx: Prisma.TransactionClient,
    landmarks: { id: string; lat: number; lng: number }[],
    matrix: (number | null)[][],
  ): Promise<RecomputeResult> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${RECOMPUTE_LOCK_KEY})`;
    if (!sameLandmarks(landmarks, await this.snapshotLandmarks(tx))) {
      throw new ConflictException({
        code: ERROR_CODES.LANDMARKS_CHANGED,
        message: 'Data patokan berubah saat jarak dihitung. Ulangi hitung ulang.',
      });
    }
    const manual = await tx.landmarkDistance.findMany({
      where: { isManual: true },
      select: { fromId: true, toId: true },
    });
    const plan = planDistanceUpdates({
      landmarkIds: landmarks.map((landmark) => landmark.id),
      matrix,
      manualKeys: new Set(manual.map((row) => pairKey(row.fromId, row.toId))),
    });

    // Semua baris hasil hitung otomatis diganti sekaligus; yang tidak lagi terjangkau ikut hilang.
    await tx.landmarkDistance.deleteMany({ where: { isManual: false } });
    await tx.landmarkDistance.createMany({
      data: plan.writes.map((write) => ({ ...write, isManual: false })),
    });
    return {
      computed: plan.writes.length,
      skippedManual: plan.skippedManual,
      unreachable: plan.unreachable,
    };
  }

  private snapshotLandmarks(
    db: Prisma.TransactionClient | PrismaService,
  ): Promise<{ id: string; lat: number; lng: number }[]> {
    return db.landmark.findMany({
      select: { id: true, lat: true, lng: true },
      orderBy: { id: 'asc' },
    });
  }
}
