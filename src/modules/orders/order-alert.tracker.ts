import { Injectable } from '@nestjs/common';
import { RealtimeService } from '../realtime/realtime.service';
import { CardAlert, OrderAlertType } from './order-alert.rules';

interface RaisedAlert {
  type: OrderAlertType;
  dailyNumber: number;
}

/**
 * Mengingat alert yang sedang menyala supaya `alert.raised` dikirim sekali saja saat mulai menyala
 * dan `alert.cleared` sekali saat padam (FR-ORD-09, FR-RT-01). Disimpan di memori: setelah restart,
 * pemindaian berikutnya menyalakan ulang alert yang masih berlaku, dan dashboard menanganinya
 * secara idempoten. Untuk lebih dari satu instance, state ini harus pindah ke Redis.
 */
@Injectable()
export class OrderAlertTracker {
  private readonly raised = new Map<string, RaisedAlert>();

  constructor(private readonly realtime: RealtimeService) {}

  /** Menyelaraskan keadaan alert satu order dengan hasil evaluasi terbaru. */
  sync(orderId: string, dailyNumber: number, alert: CardAlert | null): void {
    const current = this.raised.get(orderId);
    if (current && current.type !== alert?.type) this.clear(orderId, current);
    if (alert && current?.type !== alert.type) {
      this.raised.set(orderId, { type: alert.type, dailyNumber });
      this.realtime.emit('alert.raised', {
        type: alert.type,
        orderId,
        message: alert.message,
      });
    }
  }

  /** Memadamkan alert order yang sudah tidak ada di pemindaian (selesai, batal, atau pindah status). */
  clearMissing(activeOrderIds: ReadonlySet<string>): void {
    for (const [orderId, alert] of this.raised) {
      if (!activeOrderIds.has(orderId)) this.clear(orderId, alert);
    }
  }

  private clear(orderId: string, alert: RaisedAlert): void {
    this.raised.delete(orderId);
    this.realtime.emit('alert.cleared', {
      type: alert.type,
      orderId,
      message: `Order #${String(alert.dailyNumber).padStart(3, '0')} sudah tidak bermasalah`,
    });
  }
}
