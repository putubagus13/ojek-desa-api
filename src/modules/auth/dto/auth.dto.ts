import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from '../../../common/constants/validation.constants';
import { envelope } from '../../../common/dto/envelope';
import { personNameSchema, roleSchema, usernameSchema } from '../../../common/dto/fields';
import { shiftItemSchema } from '../../shifts/dto/shifts.dto';

export const userProfileSchema = z.object({
  id: z.string().meta({ example: 'cm4x0abc0000xyz' }),
  username: usernameSchema,
  name: personNameSchema.meta({ example: 'Budi Santoso' }),
  role: roleSchema,
  canManualDispatch: z.boolean(),
});

const loginBodySchema = z.object({
  username: usernameSchema,
  // Panjang minimal sengaja tidak dicek saat login agar kebijakan password tidak bocor.
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH).meta({ example: 'Sandi-Panjang-123' }),
});

const accessTokenSchema = z.object({
  accessToken: z.string().meta({ description: 'JWT untuk header `Authorization: Bearer`' }),
  expiresIn: z
    .number()
    .int()
    .meta({ description: 'Masa berlaku access token (detik)', example: 900 }),
});

const loginResultSchema = accessTokenSchema.extend({ user: userProfileSchema });

const meSchema = z.object({
  user: userProfileSchema,
  activeShift: shiftItemSchema
    .nullable()
    .meta({ description: 'Shift aktif milik user ini; null bila sedang tidak bertugas' }),
  permissions: z.object({
    canManualDispatch: z.boolean().meta({
      description: 'Boleh melakukan dispatch manual (tetap butuh Kunci Dispatch)',
    }),
  }),
});

export class LoginBodyDto extends createZodDto(loginBodySchema) {}
export class LoginResponseDto extends createZodDto(envelope(loginResultSchema)) {}
export class RefreshResponseDto extends createZodDto(envelope(accessTokenSchema)) {}
export class MeResponseDto extends createZodDto(envelope(meSchema)) {}

export type UserProfile = z.infer<typeof userProfileSchema>;
export type AccessTokenResult = z.infer<typeof accessTokenSchema>;
export type LoginResult = z.infer<typeof loginResultSchema>;
export type MeResult = z.infer<typeof meSchema>;
