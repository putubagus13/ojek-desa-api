import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireActiveShift } from '../../common/decorators/require-active-shift.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import {
  CancelOrderBodyDto,
  RateOrderBodyDto,
  CreateOrderBodyDto,
  ListOrdersQueryDto,
  OrderCard,
  OrderDetail,
  OrderEventItem,
  OrderEventsResponseDto,
  OrderListResponseDto,
  OrderMessageItem,
  OrderMessagesResponseDto,
  OrderResponseDto,
  UpdateOrderBodyDto,
} from './dto/orders.dto';
import { OrderActionsService } from './order-actions.service';
import { OrderEditService } from './order-edit.service';
import { OrderRatingService } from './order-rating.service';
import { OrdersService } from './orders.service';

/**
 * Order (FR-ORD-*): dibaca OWNER dan ADMIN; dibuat/diubah oleh ADMIN yang sedang bertugas
 * (OWNER tidak terikat shift). COORDINATOR tidak punya akses order.
 */
@ApiTags('orders')
@ApiBearerAuth()
@Roles(Role.OWNER, Role.ADMIN)
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly edits: OrderEditService,
    private readonly actions: OrderActionsService,
    private readonly rating: OrderRatingService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Daftar order',
    description:
      'Terbaru lebih dulu. Filter `status` (dipisah koma), `date` (YYYY-MM-DD, zona waktu aplikasi), ' +
      '`customerId`, `driverId`, dan `q` (kode, nomor WhatsApp, atau nama).',
  })
  @ApiOkResponse({ type: OrderListResponseDto })
  list(@Query() query: ListOrdersQueryDto): Promise<Paginated<OrderCard>> {
    return this.orders.list(query);
  }

  @Post()
  @RequireActiveShift()
  @Audit('order.create', 'Order')
  @ApiOperation({
    summary: 'Buat order',
    description:
      'Jemput dan tujuan berupa patokan (jarak dari tabel jarak) atau titik bebas (wajib `distanceMeters` dan, ' +
      'untuk jemput, `zoneId`). Tarif dihitung otomatis dan disimpan sebagai snapshot. Customer dibuat otomatis bila ' +
      'nomornya baru. TITIP dengan perkiraan belanja di atas batas talangan, atau customer `mustPrepay`, terkunci ' +
      '(`locked`) sampai transfer dikonfirmasi.',
  })
  @ApiCreatedResponse({ type: OrderResponseDto })
  @ApiBadRequestResponse({
    description:
      'Input tidak valid, nomor WA salah (`PHONE_INVALID`), zona jemput tidak ada (`ORDER_ZONE_INVALID`), atau jadwal salah (`SCHEDULE_INVALID`)',
  })
  @ApiConflictResponse({ description: 'Jarak patokan belum ada (`DISTANCE_NOT_AVAILABLE`)' })
  @ApiForbiddenResponse({ description: 'Belum memulai shift (`ACTIVE_SHIFT_REQUIRED`)' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateOrderBodyDto,
  ): Promise<OrderDetail> {
    return this.orders.create(user, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detail order' })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  detail(@Param('id') id: string): Promise<OrderDetail> {
    return this.orders.getDetail(id);
  }

  @Get(':id/events')
  @ApiOperation({ summary: 'Riwayat status order', description: 'Terlama lebih dulu.' })
  @ApiOkResponse({ type: OrderEventsResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  events(@Param('id') id: string): Promise<OrderEventItem[]> {
    return this.orders.events(id);
  }

  @Get(':id/messages')
  @ApiOperation({
    summary: 'Teks siap salin',
    description:
      'Teks WhatsApp yang relevan untuk status order saat ini: konfirmasi tarif (NEW/CONFIRMED), mencari driver ' +
      '(CONFIRMED/WAITING_DRIVER), dan terima kasih (COMPLETED).',
  })
  @ApiOkResponse({ type: OrderMessagesResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  messages(@Param('id') id: string): Promise<OrderMessageItem[]> {
    return this.orders.messages(id);
  }

  @Patch(':id')
  @RequireActiveShift()
  @Audit('order.update', 'Order')
  @ApiOperation({
    summary: 'Ubah order',
    description:
      'Hanya NEW atau CONFIRMED. Jemput, tujuan, dan jarak diubah bersamaan. Tarif dihitung ulang hanya bila ' +
      'layanan atau jarak berubah. Order CONFIRMED yang berubah layanan/rute/jarak/tarif/jadwal, atau menjadi ' +
      'terkunci menunggu transfer, kembali ke NEW dan perlu dikonfirmasi ulang. Tidak ada perubahan berarti ' +
      'tidak ada riwayat baru.',
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiBadRequestResponse({
    description: 'Input tidak valid atau jadwal salah (`SCHEDULE_INVALID`)',
  })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Status tidak bisa diubah (`ORDER_NOT_EDITABLE`) atau berubah serentak (`ORDER_STATUS_INVALID`)',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateOrderBodyDto,
  ): Promise<OrderDetail> {
    return this.edits.update(user, id, body);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RequireActiveShift()
  @Audit('order.confirm', 'Order')
  @ApiOperation({
    summary: 'Konfirmasi order (NEW → CONFIRMED)',
    description: 'Order yang terkunci menunggu transfer ditolak dengan `PREPAY_REQUIRED`.',
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Status bukan NEW (`ORDER_STATUS_INVALID`) atau belum transfer (`PREPAY_REQUIRED`)',
  })
  confirm(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string): Promise<OrderDetail> {
    return this.actions.confirm(user, id);
  }

  @Post(':id/rating')
  @HttpCode(200)
  @RequireActiveShift()
  @Audit('order.rate', 'Order')
  @ApiOperation({
    summary: 'Input rating customer',
    description:
      'Penilaian 1–5 untuk order `COMPLETED` (FR-ORD-08). Boleh dikoreksi; mengirim nilai yang sama tidak menambah riwayat. ' +
      'Tercatat di riwayat order dan masuk laporan driver.',
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Order belum selesai (`ORDER_STATUS_INVALID`)' })
  rate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: RateOrderBodyDto,
  ): Promise<OrderDetail> {
    return this.rating.rate(user, id, body.rating);
  }

  @Post(':id/mark-prepaid')
  @HttpCode(200)
  @RequireActiveShift()
  @Audit('order.mark-prepaid', 'Order')
  @ApiOperation({
    summary: 'Tandai transfer diterima',
    description:
      'Membuka kunci order wajib transfer. Memanggil ulang pada order yang sudah ditandai tidak mengubah apa pun.',
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Status bukan NEW/CONFIRMED (`ORDER_STATUS_INVALID`) atau tidak wajib transfer (`PREPAY_NOT_REQUIRED`)',
  })
  markPrepaid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<OrderDetail> {
    return this.actions.markPrepaid(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequireActiveShift()
  @Audit('order.cancel', 'Order')
  @ApiOperation({
    summary: 'Batalkan order',
    description: 'Alasan wajib. Hanya sebelum ON_TRIP.',
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Sudah ON_TRIP/selesai/batal (`ORDER_NOT_CANCELLABLE`)' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: CancelOrderBodyDto,
  ): Promise<OrderDetail> {
    return this.actions.cancel(user, id, body);
  }
}
