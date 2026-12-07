import { ConflictException, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { OrderDetail } from './dto/orders.dto';
import { recordAdminEvent } from './order-events';
import { findOrderRow } from './order-lookup';
import { canRate } from './order-rating.rules';
import { OrderRealtimeService } from './order-realtime.service';
import { OrdersService } from './orders.service';

const conflict = (message: string): ConflictException =>
  new ConflictException({ code: ERROR_CODES.ORDER_STATUS_INVALID, message });

/** Admin menginput penilaian customer atas perjalanan yang selesai (FR-ORD-08). */
@Injectable()
export class OrderRatingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly live: OrderRealtimeService,
  ) {}

  /**
   * Menyimpan penilaian. Boleh dikoreksi (admin salah ketik); mengirim nilai yang sama tidak mengubah
   * apa pun dan tidak menambah riwayat. Setiap perubahan tercatat di riwayat order dengan nilai lamanya.
   */
  async rate(user: AuthenticatedUser, id: string, rating: number): Promise<OrderDetail> {
    const order = await findOrderRow(this.prisma, id);
    if (!canRate(order.status)) {
      throw conflict(`Order berstatus ${order.status} belum bisa dinilai; hanya order selesai`);
    }
    if (order.rating === rating) return this.orders.getDetail(id);

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: order.id, status: 'COMPLETED' },
        data: { rating },
      });
      if (count === 0) throw conflict('Status order baru saja berubah, muat ulang');
      await recordAdminEvent(tx, {
        orderId: order.id,
        fromStatus: 'COMPLETED',
        toStatus: 'COMPLETED',
        adminId: user.id,
        note:
          order.rating === null ? `Rating ${rating}` : `Rating diubah ${order.rating} → ${rating}`,
      });
    });
    const detail = await this.orders.getDetail(id);
    this.live.updated(detail, { from: 'COMPLETED', actor: user });
    return detail;
  }
}
