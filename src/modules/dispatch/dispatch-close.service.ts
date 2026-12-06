import { Injectable, Logger } from '@nestjs/common';
import { InterestResult, Prisma } from '@prisma/client';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_AUTO_ATTEMPTS } from '../orders/order-alert.rules';
import { recordOrderEvent } from '../orders/order-events';
import { SettingsService } from '../settings/settings.service';
import { DispatchCandidatesService } from './dispatch-candidates.service';
import { DispatchNotifier } from './dispatch-notifier.service';
import { DispatchRoundService } from './dispatch-round.service';
import { outOfZoneAllowed } from './dispatch.eligibility';
import { RankedCandidate, lossReason } from './dispatch.ranking';
import { CloseOutcome, Loser } from './dispatch.types';

export type CloseTrigger = 'CLOSE' | 'FAST';

const REMINDER_COUNT = 3;
const MAX_ATTEMPTS_ON_CONFLICT = 2;

/** Order tidak lagi menunggu driver saat penetapan (mis. dibatalkan admin); seluruh transaksi dibatalkan. */
class OrderGone extends Error {}

type RoundWithContext = Prisma.DispatchRoundGetPayload<{
  include: {
    interests: true;
    order: { select: { id: true; dailyNumber: true; pickupZoneId: true; isOutOfZone: true } };
  };
}>;

/**
 * Menutup ronde dan memilih pemenang (PRD 7.5). Idempoten: ronde dikunci `FOR UPDATE` dan hanya
 * diputuskan bila masih OPEN, jadi job ganda, penyapu, dan percobaan ulang aman. Penetapan driver dan
 * order terjadi dalam satu transaksi; bila order sudah berubah, semuanya dibatalkan.
 */
@Injectable()
export class DispatchCloseService {
  private readonly logger = new Logger(DispatchCloseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly candidates: DispatchCandidatesService,
    private readonly rounds: DispatchRoundService,
    private readonly notifier: DispatchNotifier,
  ) {}

  /** `FAST` hanya berlaku bila peminatnya tepat satu; selain itu ditinggalkan untuk penutupan di akhir jendela. */
  async close(roundId: string, trigger: CloseTrigger): Promise<void> {
    const outcome = await this.decideWithRetry(roundId, trigger);
    if (outcome.type === 'ASSIGNED') {
      await this.notifier.afterAssigned(outcome);
    } else if (outcome.type === 'EXPIRED') {
      await this.afterExpired(outcome);
    }
  }

  /** Penyapu memanggil ini untuk ronde yang job penutupnya hilang (mis. Redis dikosongkan). */
  async closeOverdue(now = new Date(), graceSec = 10): Promise<number> {
    const overdue = await this.prisma.dispatchRound.findMany({
      where: { status: 'OPEN', closesAt: { lt: new Date(now.getTime() - graceSec * 1000) } },
      select: { id: true },
    });
    for (const round of overdue) await this.close(round.id, 'CLOSE');
    return overdue.length;
  }

  private async decideWithRetry(roundId: string, trigger: CloseTrigger): Promise<CloseOutcome> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_ON_CONFLICT; attempt += 1) {
      try {
        return await this.prisma.$transaction((tx) => this.decide(tx, roundId, trigger));
      } catch (error) {
        if (error instanceof OrderGone) return this.cancelGoneRound(roundId);
        // Keunikan "satu order aktif per driver" bisa bentrok bila dua keputusan berbeda berpapasan: ulangi dengan keadaan terbaru.
        if (!isUniqueViolation(error) || attempt === MAX_ATTEMPTS_ON_CONFLICT) throw error;
      }
    }
    return { type: 'SKIPPED' };
  }

  private async decide(
    tx: Prisma.TransactionClient,
    roundId: string,
    trigger: CloseTrigger,
  ): Promise<CloseOutcome> {
    await tx.$queryRaw`SELECT id FROM "DispatchRound" WHERE id = ${roundId} FOR UPDATE`;
    const round = await tx.dispatchRound.findUnique({
      where: { id: roundId },
      include: {
        interests: true,
        order: { select: { id: true, dailyNumber: true, pickupZoneId: true, isOutOfZone: true } },
      },
    });
    if (round?.status !== 'OPEN') return { type: 'SKIPPED' };
    if (trigger === 'FAST' && round.interests.length !== 1) return { type: 'SKIPPED' };

    const now = new Date();
    const taps = new Map(round.interests.map((i) => [i.driverId, i.tappedAt]));
    const ranking = await this.candidates.rank(tx, round.order, taps, now);
    const minReady = (await this.settings.getValues())['dispatch.minReadyForOutOfZone'];
    const allowed = outOfZoneAllowed({
      isOutOfZone: round.order.isOutOfZone,
      readyCount: ranking.readyCount,
      minReady,
    });

    const winner = allowed ? await this.claimWinner(tx, ranking.ranked, round.orderId, now) : null;
    if (winner) return this.settleAssigned(tx, round, ranking.ranked, winner, now);
    if (trigger === 'FAST') return { type: 'SKIPPED' };
    const reason = allowed
      ? 'Tidak ada peminat yang memenuhi syarat'
      : 'Driver READY tidak cukup untuk order luar zona';
    return this.settleExpired(tx, round, reason, now);
  }

  /** Kandidat berurutan: driver READY→BUSY, lalu order WAITING_DRIVER→ASSIGNED. Driver yang gagal diklaim dilewati. */
  private async claimWinner(
    tx: Prisma.TransactionClient,
    ranked: RankedCandidate[],
    orderId: string,
    now: Date,
  ): Promise<RankedCandidate | null> {
    for (const candidate of ranked) {
      const driver = await tx.driver.updateMany({
        where: { id: candidate.id, accountStatus: 'ACTIVE', workStatus: 'READY' },
        data: { workStatus: 'BUSY', readySince: null, lastActivityAt: now },
      });
      if (driver.count === 0) continue;
      const order = await tx.order.updateMany({
        where: { id: orderId, status: 'WAITING_DRIVER' },
        data: { status: 'ASSIGNED', driverId: candidate.id, statusChangedAt: now },
      });
      if (order.count === 0) throw new OrderGone();
      return candidate;
    }
    return null;
  }

  private async settleAssigned(
    tx: Prisma.TransactionClient,
    round: RoundWithContext,
    ranked: RankedCandidate[],
    winner: RankedCandidate,
    now: Date,
  ): Promise<CloseOutcome> {
    const people = await tx.driver.findMany({
      where: { id: { in: round.interests.map((i) => i.driverId) } },
      select: { id: true, name: true, plate: true, telegramUserId: true },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    const losers = await this.markInterests(tx, round, ranked, winner, byId);
    const person = byId.get(winner.id);
    await tx.dispatchRound.update({
      where: { id: round.id },
      data: { status: 'CLOSED', closedAt: now, winnerDriverId: winner.id, decidedBy: 'BOT' },
    });
    await recordOrderEvent(tx, {
      orderId: round.orderId,
      fromStatus: 'WAITING_DRIVER',
      toStatus: 'ASSIGNED',
      actorType: 'BOT',
      actorId: null,
      note: `Ditetapkan ke ${person?.name ?? winner.id} (otomatis, ronde ${round.attempt})`,
    });
    return {
      type: 'ASSIGNED',
      ...this.contextOf(round),
      winner: {
        id: winner.id,
        name: person?.name ?? '',
        plate: person?.plate ?? '',
        telegramUserId: person?.telegramUserId ?? 0n,
      },
      losers,
    };
  }

  /** Mencatat hasil tiap peminat; mengembalikan yang kalah (beserta alasannya) untuk dikabari. */
  private async markInterests(
    tx: Prisma.TransactionClient,
    round: RoundWithContext,
    ranked: RankedCandidate[],
    winner: RankedCandidate,
    people: ReadonlyMap<string, { telegramUserId: bigint | null }>,
  ): Promise<Loser[]> {
    const losers: Loser[] = [];
    for (const interest of round.interests) {
      const candidate = ranked.find((c) => c.id === interest.driverId);
      const result: InterestResult =
        interest.driverId === winner.id
          ? 'WON'
          : candidate && candidate.rank > winner.rank
            ? lossReason(winner, candidate)
            : 'INELIGIBLE';
      await tx.dispatchInterest.update({
        where: { roundId_driverId: { roundId: round.id, driverId: interest.driverId } },
        data: { result },
      });
      const telegramUserId = people.get(interest.driverId)?.telegramUserId;
      if (result !== 'WON' && telegramUserId != null) {
        losers.push({ driverId: interest.driverId, telegramUserId, result });
      }
    }
    return losers;
  }

  private async settleExpired(
    tx: Prisma.TransactionClient,
    round: RoundWithContext,
    reason: string,
    now: Date,
  ): Promise<CloseOutcome> {
    await tx.dispatchInterest.updateMany({
      where: { roundId: round.id },
      data: { result: 'INELIGIBLE' },
    });
    await tx.dispatchRound.update({
      where: { id: round.id },
      data: { status: 'EXPIRED', closedAt: now, reason },
    });
    return { type: 'EXPIRED', ...this.contextOf(round) };
  }

  private contextOf(
    round: RoundWithContext,
  ): Omit<Extract<CloseOutcome, { type: 'EXPIRED' }>, 'type'> {
    return {
      roundId: round.id,
      orderId: round.orderId,
      attempt: round.attempt,
      dailyNumber: round.order.dailyNumber,
      groupMessageId: round.telegramMessageId,
    };
  }

  private async cancelGoneRound(roundId: string): Promise<CloseOutcome> {
    await this.prisma.dispatchRound.updateMany({
      where: { id: roundId, status: 'OPEN' },
      data: {
        status: 'CANCELLED',
        closedAt: new Date(),
        reason: 'Order tidak lagi menunggu driver',
      },
    });
    return { type: 'SKIPPED' };
  }

  /** Ronde 1 kosong → ronde ulang (dengan DM ke 3 teratas). Ronde ulang kosong → menyerah (NO_DRIVER). */
  private async afterExpired(outcome: Extract<CloseOutcome, { type: 'EXPIRED' }>): Promise<void> {
    const willRetry = outcome.attempt < MAX_AUTO_ATTEMPTS;
    await this.notifier.afterExpired(outcome, willRetry);
    if (!willRetry) return;
    try {
      await this.rounds.openRound({
        orderId: outcome.orderId,
        actor: { type: 'SYSTEM' },
        attempt: outcome.attempt + 1,
      });
      await this.remindTop(outcome);
    } catch (error) {
      this.logger.error(`Ronde ulang order ${outcome.orderId} gagal dibuka: ${String(error)}`);
      await this.recordFailedRetry(outcome);
      await this.notifier.afterExpired(outcome, false);
    }
  }

  private async remindTop(outcome: Extract<CloseOutcome, { type: 'EXPIRED' }>): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: outcome.orderId },
      select: { id: true, pickupZoneId: true },
    });
    const { ranked, ready } = await this.candidates.rank(this.prisma, order, null, new Date());
    const chat = new Map(ready.map((d) => [d.id, d.telegramUserId]));
    const top = ranked
      .slice(0, REMINDER_COUNT)
      .flatMap((c) => (chat.has(c.id) ? [chat.get(c.id) as bigint] : []));
    await this.notifier.remind(outcome.dailyNumber, top);
  }

  /** Ronde ulang gagal dibuka: catat sebagai percobaan kedua yang gagal agar order tampil NO_DRIVER, bukan menggantung. */
  private async recordFailedRetry(
    outcome: Extract<CloseOutcome, { type: 'EXPIRED' }>,
  ): Promise<void> {
    await this.prisma.dispatchRound.create({
      data: {
        orderId: outcome.orderId,
        mode: 'AUTO',
        status: 'EXPIRED',
        attempt: outcome.attempt + 1,
        closedAt: new Date(),
        reason: 'Gagal membuka ronde ulang',
      },
    });
  }
}
