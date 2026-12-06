import { OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { AUTH_EXPIRED_EVENT, REALTIME_NAMESPACE, roomsOfRole } from './realtime.constants';
import { RealtimeAuthService } from './realtime-auth.service';
import { RealtimeService } from './realtime.service';

/**
 * Namespace `/realtime` untuk dashboard. Sengaja tanpa `@SubscribeMessage`: klien hanya
 * mendengarkan, tidak bisa memicu apa pun lewat socket. Autentikasi dilakukan di middleware
 * handshake, jadi koneksi tanpa token valid tidak pernah terbentuk.
 */
@WebSocketGateway({ namespace: REALTIME_NAMESPACE })
export class RealtimeGateway implements OnGatewayInit<Namespace> {
  constructor(
    private readonly auth: RealtimeAuthService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(namespace: Namespace): void {
    this.realtime.attach(namespace);
    namespace.use((socket, next) => {
      void this.admit(socket).then(next);
    });
  }

  /** Menerima koneksi yang sah ke room sesuai perannya; selain itu menolak dengan `connect_error`. */
  private async admit(socket: Socket): Promise<Error | undefined> {
    const result = await this.auth.authenticate(socket.handshake.auth);
    if (typeof result === 'string') {
      return Object.assign(new Error(result), { data: { code: result } });
    }
    socket.data = { userId: result.user.id };
    await socket.join([...roomsOfRole(result.user.role)]);
    this.disconnectAtExpiry(socket, result.expiresAt);
    return undefined;
  }

  /**
   * Access token berumur pendek. Koneksi diputus saat token habis supaya akun yang dinonaktifkan
   * tidak mendengarkan tanpa batas; klien memperbarui token lalu menyambung ulang.
   */
  private disconnectAtExpiry(socket: Socket, expiresAt: Date): void {
    const timer = setTimeout(
      () => {
        socket.emit(AUTH_EXPIRED_EVENT);
        socket.disconnect(true);
      },
      Math.max(0, expiresAt.getTime() - Date.now()),
    );
    timer.unref();
    socket.on('disconnect', () => clearTimeout(timer));
  }
}
