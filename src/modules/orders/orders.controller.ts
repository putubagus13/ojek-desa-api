import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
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
} from './dto/orders.dto';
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
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({
    summary: 'Daftar order',
    description:
      'Terbaru lebih dulu. Filter `status` (dipisah koma), `date` (YYYY-MM-DD, zona waktu aplikasi), ' +
      '`customerId`, dan `q` (kode, nomor WhatsApp, atau nama).',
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
}
