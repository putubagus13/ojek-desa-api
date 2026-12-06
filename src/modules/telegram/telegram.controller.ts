import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import { SkipAudit } from '../../common/decorators/audit.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SkipEnvelope } from '../../common/decorators/skip-envelope.decorator';
import { WEBHOOK_ROUTE, WEBHOOK_SECRET_HEADER } from './telegram.constants';
import { TelegramService } from './telegram.service';

/** Telegram selalu mengirim `update_id`; isi selebihnya diperiksa grammY. */
const updateEnvelopeSchema = z.looseObject({ update_id: z.number().int() });

/**
 * Penerima webhook Telegram (mode produksi). Publik karena Telegram tidak punya kredensial kita; yang
 * melindunginya adalah secret di path **dan** di header. Secret salah dijawab 404, bukan 401, agar
 * keberadaan endpoint tidak terkonfirmasi. Tidak ikut Swagger: bukan bagian kontrak untuk frontend.
 */
@ApiExcludeController()
@Public()
@SkipThrottle()
@SkipEnvelope()
@Controller()
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Post(WEBHOOK_ROUTE)
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  async webhook(
    @Param('secret') secret: string,
    @Headers(WEBHOOK_SECRET_HEADER) headerSecret: string | undefined,
    @Body() body: unknown,
  ): Promise<Record<string, never>> {
    if (!this.telegram.webhookMode || !this.telegram.isValidWebhookSecret(secret, headerSecret)) {
      throw new NotFoundException();
    }
    const parsed = updateEnvelopeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();

    await this.telegram.handleUpdate(parsed.data);
    return {};
  }
}
