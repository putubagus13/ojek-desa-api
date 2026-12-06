import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireActiveShift } from '../../common/decorators/require-active-shift.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { OrderDetail, OrderResponseDto } from '../orders/dto/orders.dto';
import { OrdersService } from '../orders/orders.service';
import { DispatchBodyDto } from './dto/dispatch.dto';
import { DispatchRoundService } from './dispatch-round.service';

@ApiTags('dispatch')
@ApiBearerAuth()
@Roles(Role.OWNER, Role.ADMIN)
@Controller('orders')
export class DispatchController {
  constructor(
    private readonly rounds: DispatchRoundService,
    private readonly orders: OrdersService,
  ) {}

  @Post(':id/dispatch')
  @HttpCode(HttpStatus.OK)
  @RequireActiveShift()
  @Audit('dispatch.open', 'Order')
  @ApiOperation({
    summary: 'Kirim order ke driver (dispatch otomatis)',
    description:
      'Order `CONFIRMED` (atau `WAITING_DRIVER` tanpa ronde terbuka) menjadi `WAITING_DRIVER`, diposting ke Grup Order tanpa data ' +
      'customer, dan jendela minat dibuka selama `dispatch.windowSec`. Driver menekan AMBIL; pemenang dipilih otomatis dan mendapat ' +
      'detail lewat DM. Tanpa peminat, ronde diulang sekali, lalu muncul alert `NO_DRIVER`. Kemajuan datang lewat event realtime ' +
      '`dispatch.*` dan `order.*`; respons ini memuat order beserta `round` yang baru dibuka.',
  })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiNotFoundResponse({ description: 'Order tidak ada (`ORDER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Status tidak bisa didispatch (`DISPATCH_NOT_AVAILABLE`), ronde sudah terbuka (`DISPATCH_ALREADY_OPEN`), atau terkunci menunggu transfer (`PREPAY_REQUIRED`)',
  })
  @ApiServiceUnavailableResponse({
    description:
      'Bot atau grup order belum dikonfigurasi (`BOT_NOT_CONFIGURED`, `ORDER_GROUP_NOT_CONFIGURED`)',
  })
  @ApiBadGatewayResponse({
    description: 'Gagal memposting ke grup (`BOT_UNAVAILABLE`); ronde dibatalkan',
  })
  async dispatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: DispatchBodyDto,
  ): Promise<OrderDetail> {
    void body;
    await this.rounds.openRound({ orderId: id, actor: { type: 'ADMIN', userId: user.id } });
    return this.orders.getDetail(id);
  }
}
