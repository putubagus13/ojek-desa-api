import { OrderStatus } from '@prisma/client';
import { LossReason } from './dispatch.ranking';

export type RoundActor = { type: 'ADMIN'; userId: string } | { type: 'SYSTEM' };

export interface OpenRoundInput {
  orderId: string;
  actor: RoundActor;
  /** 1 = ronde pertama; 2 = ronde ulang otomatis. */
  attempt?: number;
  /** Lama jendela minat; bila kosong memakai `dispatch.windowSec`. Order terjadwal memakai jendela yang lebih panjang. */
  windowSec?: number;
  /** Catatan riwayat order; bila kosong "Mencari driver (ronde N)". */
  note?: string;
}

export interface OpenedRound {
  roundId: string;
  orderId: string;
  attempt: number;
  closesAt: Date;
  windowSec: number;
  /** Status order sebelum ronde dibuka; dipakai untuk membatalkan dengan rapi bila pos grup gagal. */
  fromStatus: OrderStatus;
}

export type InterestOutcome =
  | { status: 'RECORDED' | 'ALREADY'; count: number }
  | { status: 'ROUND_CLOSED' | 'NOT_READY' | 'EXCLUDED' };

export interface Loser {
  driverId: string;
  telegramUserId: bigint;
  result: LossReason | 'INELIGIBLE';
}

export interface RoundContext {
  roundId: string;
  orderId: string;
  attempt: number;
  dailyNumber: number;
  groupMessageId: number | null;
  /** Lama jendela ronde ini (detik); ronde ulang mewarisinya. `null` bila penutupnya tidak tercatat. */
  windowSec: number | null;
}

export type CloseOutcome =
  | { type: 'SKIPPED' }
  | (RoundContext & {
      type: 'ASSIGNED';
      winner: { id: string; name: string; plate: string; telegramUserId: bigint };
      losers: Loser[];
    })
  | (RoundContext & { type: 'EXPIRED' });
