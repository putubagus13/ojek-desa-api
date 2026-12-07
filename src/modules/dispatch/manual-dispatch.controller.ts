import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireElevation } from '../../common/decorators/require-elevation.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { OrderDetail, OrderResponseDto } from '../orders/dto/orders.dto';
import { OrdersService } from '../orders/orders.service';
import { DispatchManualService } from './dispatch-manual.service';
import { DispatchReassignService } from './dispatch-reassign.service';
import {
  CandidateList,
  CandidateListResponseDto,
  ManualDriverBodyDto,
  ManualStatusBodyDto,
} from './dto/dispatch-manual.dto';

const ELEVATION_NOTE =
  'Butuh Kunci Dispatch: header `X-Elevation-Token` dari `POST /auth/elevate`. Alasan wajib. ADMIN harus berizin dispatch manual dan sedang bertugas.';
const ELEVATION_ERRORS =
  'Tanpa/kedaluwarsa/tidak valid elevation token (`ELEVATION_REQUIRED`, `ELEVATION_EXPIRED`, `ELEVATION_INVALID`) atau tanpa izin (`DISPATCH_KEY_NOT_ALLOWED`)';

/** Dispatch manual (PRD 7.6). Semua aksi tulis memakai `assignDriver()` yang sama dengan dispatch otomatis. */
@ApiTags('dispatch')
@ApiBearerAuth()
@Roles(Role.OWNER, Role.ADMIN)
@Controller('orders')
export class ManualDispatchController {
  constructor(
    private readonly manual: DispatchManualService,
    private readonly reassigns: DispatchReassignService,
    private readonly orders: OrdersService,
  ) {}

  @Get(':id/candidates')
  @ApiOperation({
    summary: 'Kandidat driver terurut',
    description:
      'Saran: semua driver READY yang sah, diurutkan dengan algoritma yang sama dengan dispatch otomatis (zona, order hari ini, lama menunggu). ' +
      'Hanya lihat, tanpa elevation. Admin boleh memilih driver mana pun yang READY, tidak harus peringkat teratas.',
  })
  @ApiOkResponse({ type: CandidateListResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  candidates(@Param('id') id: string): Promise<CandidateList> {
    return this.manual.candidateList(id);
  }

  @Post(':id/assign')
  @HttpCode(HttpStatus.OK)
  @RequireElevation()
  @Audit('order.assign_manual', 'Order')
  @ApiOperation({
    summary: 'Tetapkan driver secara manual',
    description: `Order CONFIRMED (atau WAITING_DRIVER tanpa ronde terbuka) langsung ASSIGNED ke driver pilihan admin. ${ELEVATION_NOTE}`,
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiForbiddenResponse({ description: ELEVATION_ERRORS })
  @ApiConflictResponse({
    description:
      'Status tidak bisa (`DISPATCH_NOT_AVAILABLE`), ada ronde terbuka → pakai take-over (`DISPATCH_ROUND_OPEN`), driver tidak READY (`DRIVER_NOT_AVAILABLE`), atau terkunci transfer (`PREPAY_REQUIRED`)',
  })
  async assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ManualDriverBodyDto,
  ): Promise<OrderDetail> {
    await this.manual.assign(user, id, body);
    return this.orders.getDetail(id);
  }

  @Post(':id/take-over')
  @HttpCode(HttpStatus.OK)
  @RequireElevation()
  @Audit('order.take_over', 'Order')
  @ApiOperation({
    summary: 'Ambil alih ronde otomatis',
    description: `Menghentikan ronde otomatis yang sedang terbuka (pesan grup diubah, tombol AMBIL hilang) lalu menetapkan driver pilihan admin. ${ELEVATION_NOTE}`,
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiForbiddenResponse({ description: ELEVATION_ERRORS })
  @ApiConflictResponse({
    description:
      'Tidak ada ronde terbuka (`DISPATCH_NO_OPEN_ROUND`), driver tidak READY (`DRIVER_NOT_AVAILABLE`), atau status berubah (`ORDER_STATUS_INVALID`)',
  })
  async takeOver(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ManualDriverBodyDto,
  ): Promise<OrderDetail> {
    await this.manual.takeOver(user, id, body);
    return this.orders.getDetail(id);
  }

  @Post(':id/reassign')
  @HttpCode(HttpStatus.OK)
  @RequireElevation()
  @Audit('order.reassign', 'Order')
  @ApiOperation({
    summary: 'Ganti driver',
    description: `Untuk order ASSIGNED atau HEADING_PICKUP. Driver lama kembali READY dan diberi tahu; driver baru menerima detail dan order kembali ASSIGNED. ${ELEVATION_NOTE}`,
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiForbiddenResponse({ description: ELEVATION_ERRORS })
  @ApiConflictResponse({
    description:
      'Status tidak bisa (`ORDER_STATUS_INVALID`), driver sama (`DISPATCH_SAME_DRIVER`), atau driver baru tidak READY (`DRIVER_NOT_AVAILABLE`)',
  })
  async reassign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ManualDriverBodyDto,
  ): Promise<OrderDetail> {
    await this.reassigns.reassign(user, id, body);
    return this.orders.getDetail(id);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @RequireElevation()
  @Audit('order.status_manual', 'Order')
  @ApiOperation({
    summary: 'Ubah status atas nama driver',
    description: `Langkah maju saja (OTW → JEMPUT → SELESAI), mis. saat HP driver mati. Pembatalan tetap lewat \`POST /orders/{id}/cancel\`. ${ELEVATION_NOTE}`,
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiForbiddenResponse({ description: ELEVATION_ERRORS })
  @ApiConflictResponse({
    description: 'Langkah tidak berlaku untuk status sekarang (`ORDER_STATUS_INVALID`)',
  })
  async status(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ManualStatusBodyDto,
  ): Promise<OrderDetail> {
    await this.reassigns.statusOnBehalf(user, id, body);
    return this.orders.getDetail(id);
  }
}
