import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/pagination';
import {
  CreateCustomerBodyDto,
  CustomerItem,
  CustomerListResponseDto,
  CustomerResponseDto,
  ListCustomersQueryDto,
  UpdateCustomerBodyDto,
} from './dto/customers.dto';
import { CustomersService } from './customers.service';

/** Data customer (FR-CUS-01..03). Nomor lengkap hanya untuk OWNER dan ADMIN. */
@ApiTags('customers')
@ApiBearerAuth()
@Roles(Role.OWNER, Role.ADMIN)
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @ApiOperation({
    summary: 'Cari customer',
    description:
      'Pencarian lewat nomor WhatsApp (format apa pun, boleh sebagian, mis. `0812`) atau nama. ' +
      'Terbaru lebih dulu.',
  })
  @ApiOkResponse({ type: CustomerListResponseDto })
  list(@Query() query: ListCustomersQueryDto): Promise<Paginated<CustomerItem>> {
    return this.customers.list(query);
  }

  @Post()
  @Audit('customer.create', 'Customer')
  @ApiOperation({
    summary: 'Buat customer',
    description:
      'Nomor dinormalisasi ke `62xxxxxxxxxx`. Customer juga dibuat otomatis saat order pertama, ' +
      'jadi endpoint ini hanya untuk mendaftarkan lebih awal (mis. menandai `mustPrepay`).',
  })
  @ApiCreatedResponse({ type: CustomerResponseDto })
  @ApiConflictResponse({ description: 'Nomor sudah terdaftar (`CUSTOMER_PHONE_TAKEN`)' })
  create(@Body() body: CreateCustomerBodyDto): Promise<CustomerItem> {
    return this.customers.create(body);
  }

  @Patch(':id')
  @Audit('customer.update', 'Customer')
  @ApiOperation({
    summary: 'Ubah customer',
    description: 'Nama, penanda wajib transfer, dan catatan. Nomor tidak bisa diganti.',
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  @ApiNotFoundResponse({ description: 'Customer tidak ada (`CUSTOMER_NOT_FOUND`)' })
  update(@Param('id') id: string, @Body() body: UpdateCustomerBodyDto): Promise<CustomerItem> {
    return this.customers.update(id, body);
  }
}
