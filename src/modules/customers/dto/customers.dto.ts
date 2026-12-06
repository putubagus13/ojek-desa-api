import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope, paginatedEnvelope } from '../../../common/dto/envelope';
import { paginationQuerySchema } from '../../../common/dto/pagination';
import { normalizePhone } from '../../../common/utils/phone';

const NAME_MAX_LENGTH = 100;
const NOTE_MAX_LENGTH = 500;
const SEARCH_MAX_LENGTH = 50;

/** Diterima dalam format apa pun (`0812-…`, `+62 812…`); service menyimpannya sebagai `62xxxxxxxxxx`. */
export const phoneInputSchema = z
  .string()
  .trim()
  .min(1)
  .max(30)
  .refine((value) => normalizePhone(value) !== null, {
    message: 'bukan nomor WhatsApp seluler Indonesia yang valid',
  })
  .meta({ example: '0812-3456-7890' });

const customerItemSchema = z.object({
  id: z.string(),
  phone: z.string().meta({ description: 'Format 62xxxxxxxxxx', example: '6281234567890' }),
  name: z.string().nullable(),
  mustPrepay: z.boolean().meta({ description: 'Wajib transfer dulu untuk order TITIP' }),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const nameSchema = z.string().trim().min(1).max(NAME_MAX_LENGTH);
const noteSchema = z.string().trim().min(1).max(NOTE_MAX_LENGTH);

const createCustomerBodySchema = z.object({
  phone: phoneInputSchema,
  name: nameSchema.optional(),
  mustPrepay: z.boolean().default(false),
  note: noteSchema.optional(),
});

const updateCustomerBodySchema = z
  .object({
    name: nameSchema.nullable().optional().meta({ description: 'null menghapus nama' }),
    mustPrepay: z.boolean().optional(),
    note: noteSchema.nullable().optional().meta({ description: 'null menghapus catatan' }),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'minimal satu field harus diisi',
  });

const listCustomersQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(SEARCH_MAX_LENGTH).optional().meta({
    description: 'Nomor (format apa pun, boleh sebagian) atau nama',
  }),
  mustPrepay: z.enum(['true', 'false']).optional(),
});

export class CreateCustomerBodyDto extends createZodDto(createCustomerBodySchema) {}
export class UpdateCustomerBodyDto extends createZodDto(updateCustomerBodySchema) {}
export class ListCustomersQueryDto extends createZodDto(listCustomersQuerySchema) {}
export class CustomerResponseDto extends createZodDto(envelope(customerItemSchema)) {}
export class CustomerListResponseDto extends createZodDto(paginatedEnvelope(customerItemSchema)) {}

export type CustomerItem = z.infer<typeof customerItemSchema>;
export type CreateCustomerBody = z.infer<typeof createCustomerBodySchema>;
export type UpdateCustomerBody = z.infer<typeof updateCustomerBodySchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
