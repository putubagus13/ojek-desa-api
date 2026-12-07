import { Injectable } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { TelegramService } from '../telegram/telegram.service';
import { DISPATCH_MODE_KEY, DispatchModeValue, parseStoredMode } from './dispatch-mode.rules';
import { DispatchModeState } from './dto/dispatch-mode.dto';

/**
 * Mode dispatch global (FR-DSP-01, FR-DSP-08). Hanya menjadi default dan banner di dashboard: dispatch otomatis tetap bisa
 * dipakai saat mode `MANUAL` (tombol diberi peringatan). Mode **tidak pernah** berpindah sendiri saat bot bermasalah
 * (FR-DSP-09); keadaan bot dikirim bersama supaya banner "Bot bermasalah, pertimbangkan mode Manual" bisa tampil.
 */
@Injectable()
export class DispatchModeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly realtime: RealtimeService,
  ) {}

  async current(): Promise<DispatchModeState> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: DISPATCH_MODE_KEY } });
    const changer = row?.updatedBy
      ? await this.prisma.user.findUnique({
          where: { id: row.updatedBy },
          select: { id: true, name: true },
        })
      : null;
    return {
      mode: parseStoredMode(row?.value),
      changedAt: row ? row.updatedAt.toISOString() : null,
      changedBy: changer,
      bot: { health: this.telegram.health(), lastError: this.telegram.lastError },
    };
  }

  /** Mengubah mode. Memanggil dengan mode yang sama tidak mengubah apa pun dan tidak mengirim event. */
  async change(user: AuthenticatedUser, mode: DispatchModeValue): Promise<DispatchModeState> {
    const before = await this.current();
    if (before.mode === mode && before.changedAt !== null) return before;

    const row = await this.prisma.appSetting.upsert({
      where: { key: DISPATCH_MODE_KEY },
      create: { key: DISPATCH_MODE_KEY, value: mode, updatedBy: user.id },
      update: { value: mode, updatedBy: user.id },
    });
    if (before.mode !== mode) {
      this.realtime.emit('dispatch.mode_changed', {
        mode,
        by: { id: user.id, name: user.name },
        at: row.updatedAt.toISOString(),
      });
    }
    return this.current();
  }
}
