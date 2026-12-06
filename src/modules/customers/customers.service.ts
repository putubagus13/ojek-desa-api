import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Customer, Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Paginated, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { normalizePhone } from '../../common/utils/phone';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import {
  CreateCustomerBody,
  CustomerItem,
  ListCustomersQuery,
  UpdateCustomerBody,
} from './dto/customers.dto';
import { phoneSearchTerm } from './customers.rules';

const toItem = (row: Customer): CustomerItem => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

const customerNotFound = (): NotFoundException =>
  new NotFoundException({
    code: ERROR_CODES.CUSTOMER_NOT_FOUND,
    message: 'Customer tidak ditemukan',
  });

export const invalidPhone = (): BadRequestException =>
  new BadRequestException({
    code: ERROR_CODES.PHONE_INVALID,
    message: 'Nomor WhatsApp tidak valid. Gunakan nomor seluler Indonesia, mis. 0812-3456-7890.',
  });

function toWhere(query: ListCustomersQuery): Prisma.CustomerWhereInput {
  const phoneTerm = query.q ? phoneSearchTerm(query.q) : null;
  const byQuery: Prisma.CustomerWhereInput = !query.q
    ? {}
    : {
        OR: [
          ...(phoneTerm ? [{ phone: { contains: phoneTerm } }] : []),
          { name: { contains: query.q, mode: 'insensitive' } },
        ],
      };
  return {
    ...byQuery,
    mustPrepay: query.mustPrepay === undefined ? undefined : query.mustPrepay === 'true',
  };
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditContext: AuditContext,
  ) {}

  async list(query: ListCustomersQuery): Promise<Paginated<CustomerItem>> {
    const where = toWhere(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(query),
      }),
      this.prisma.customer.count({ where }),
    ]);
    return toPaginated(rows.map(toItem), total, query);
  }

  /** Nomor disimpan dalam bentuk baku; format penulisan yang berbeda untuk nomor yang sama dianggap duplikat. */
  async create(input: CreateCustomerBody): Promise<CustomerItem> {
    const phone = normalizePhone(input.phone);
    if (!phone) throw invalidPhone();
    try {
      const created = await this.prisma.customer.create({
        data: { phone, name: input.name, mustPrepay: input.mustPrepay, note: input.note },
      });
      return toItem(created);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const existing = await this.prisma.customer.findUnique({ where: { phone } });
      throw new ConflictException({
        code: ERROR_CODES.CUSTOMER_PHONE_TAKEN,
        message: 'Nomor ini sudah terdaftar sebagai customer',
        details: { customerId: existing?.id },
      });
    }
  }

  /**
   * Customer otomatis dibuat saat order pertama (FR-CUS-02). `upsert` atomik di database, jadi dua order
   * pertama bersamaan untuk nomor yang sama tidak bentrok. Nama hanya diisi bila customer belum punya nama.
   */
  async findOrCreate(
    tx: Prisma.TransactionClient,
    input: { phone: string; name?: string },
  ): Promise<Customer> {
    const phone = normalizePhone(input.phone);
    if (!phone) throw invalidPhone();
    const customer = await tx.customer.upsert({
      where: { phone },
      create: { phone, name: input.name },
      update: {},
    });
    if (input.name && !customer.name) {
      return tx.customer.update({ where: { id: customer.id }, data: { name: input.name } });
    }
    return customer;
  }

  async update(id: string, patch: UpdateCustomerBody): Promise<CustomerItem> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) throw customerNotFound();
      this.auditContext.setBefore(toItem(before));
      const updated = await tx.customer.update({ where: { id }, data: patch });
      return toItem(updated);
    });
  }
}
