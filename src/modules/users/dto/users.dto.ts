import { Role } from '@prisma/client';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope, paginatedEnvelope } from '../../../common/dto/envelope';
import {
  passwordSchema,
  personNameSchema,
  roleSchema,
  usernameSchema,
} from '../../../common/dto/fields';
import { paginationQuerySchema } from '../../../common/dto/pagination';

const MAX_SEARCH_LENGTH = 50;

/** OWNER tidak bisa dibuat atau diberikan lewat API; hanya seed yang membuatnya. */
const assignableRoleSchema = z.enum([Role.ADMIN, Role.COORDINATOR]);

const userItemSchema = z.object({
  id: z.string().meta({ example: 'cm4x0abc0000xyz' }),
  username: usernameSchema,
  name: personNameSchema.meta({ example: 'Budi Santoso' }),
  role: roleSchema,
  canManualDispatch: z.boolean().meta({
    description: 'Izin dispatch manual. Hanya berlaku untuk ADMIN; peran lain selalu false.',
  }),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
});

const createUserBodySchema = z.object({
  username: usernameSchema,
  name: personNameSchema,
  role: assignableRoleSchema,
  password: passwordSchema.meta({ description: 'Password awal; minimal 10 karakter' }),
  canManualDispatch: z.boolean().default(false),
});

const updateUserBodySchema = z
  .object({
    name: personNameSchema.optional(),
    role: assignableRoleSchema.optional(),
    isActive: z.boolean().optional().meta({
      description: 'false menonaktifkan akun dan langsung mengakhiri semua sesi login-nya',
    }),
    canManualDispatch: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'minimal satu field harus diisi',
  });

const resetPasswordBodySchema = z.object({
  newPassword: passwordSchema.meta({ description: 'Password baru; minimal 10 karakter' }),
});

// Boolean pada query string dibaca sebagai teks lalu diubah di service; z.stringbool() memakai
// transform yang tidak bisa dipetakan ke JSON Schema (dan membuat Swagger gagal dibuat).
const booleanQuerySchema = z.enum(['true', 'false']);

const listUsersQuerySchema = paginationQuerySchema.extend({
  role: roleSchema.optional(),
  isActive: booleanQuerySchema.optional(),
  q: z.string().trim().max(MAX_SEARCH_LENGTH).optional().meta({
    description: 'Cari di username atau nama (tanpa membedakan huruf besar/kecil)',
  }),
});

import { pinField } from '../../auth/dto/auth.dto';

const resetDispatchKeySchema = z.strictObject({ pin: pinField });
export class ResetDispatchKeyBodyDto extends createZodDto(resetDispatchKeySchema) {}

export class CreateUserBodyDto extends createZodDto(createUserBodySchema) {}
export class UpdateUserBodyDto extends createZodDto(updateUserBodySchema) {}
export class ResetPasswordBodyDto extends createZodDto(resetPasswordBodySchema) {}
export class ListUsersQueryDto extends createZodDto(listUsersQuerySchema) {}
export class UserResponseDto extends createZodDto(envelope(userItemSchema)) {}
export class UserListResponseDto extends createZodDto(paginatedEnvelope(userItemSchema)) {}

export type UserItem = z.infer<typeof userItemSchema>;
export type CreateUserBody = z.infer<typeof createUserBodySchema>;
export type UpdateUserBody = z.infer<typeof updateUserBodySchema>;
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
