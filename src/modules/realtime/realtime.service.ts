import { Injectable, Logger } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { ROOM_OF_EVENT } from './realtime.constants';
import { RealtimeEventName, RealtimeEvents } from './realtime.events';

/**
 * Satu-satunya pintu untuk mendorong event ke dashboard (FR-RT-01). Modul lain memanggil `emit`
 * **setelah** transaksi database commit, sehingga klien tidak pernah menerima event dari
 * perubahan yang akhirnya di-rollback. Kegagalan mengirim tidak boleh menggagalkan request.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private namespace: Namespace | null = null;

  attach(namespace: Namespace): void {
    this.namespace = namespace;
  }

  emit<E extends RealtimeEventName>(event: E, payload: RealtimeEvents[E]): void {
    if (!this.namespace) return;
    try {
      this.namespace.to(ROOM_OF_EVENT[event]).emit(event, payload);
    } catch (error) {
      this.logger.warn(`Gagal mengirim event ${event}: ${String(error)}`);
    }
  }
}
