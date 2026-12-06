import { Injectable } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { RealtimeService } from '../realtime/realtime.service';
import { OrderDetail } from './dto/orders.dto';
import { OrderAlertTracker } from './order-alert.tracker';
import { detailToCard } from './order-mapper';

/**
 * Menerjemahkan perubahan order menjadi event realtime. Dipanggil **setelah** transaksi commit
 * dengan detail order terbaru, sehingga klien tidak menerima keadaan yang di-rollback.
 */
@Injectable()
export class OrderRealtimeService {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly alerts: OrderAlertTracker,
  ) {}

  created(order: OrderDetail): void {
    this.realtime.emit('order.created', detailToCard(order));
    this.alerts.sync(order.id, order.dailyNumber, order.alert);
  }

  /** `from` diisi bila status berpindah; perubahan data tanpa pindah status hanya mengirim `order.updated`. */
  updated(
    order: OrderDetail,
    change: { from: OrderStatus; actor: AuthenticatedUser | null },
  ): void {
    this.realtime.emit('order.updated', detailToCard(order));
    if (change.from !== order.status) {
      this.realtime.emit('order.status_changed', {
        orderId: order.id,
        from: change.from,
        to: order.status,
        actor: change.actor ? { id: change.actor.id, name: change.actor.name } : null,
      });
    }
    this.alerts.sync(order.id, order.dailyNumber, order.alert);
  }
}
