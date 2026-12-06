import { Role } from '@prisma/client';
import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PERSON_NAME_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from '../constants/validation.constants';

/** Username disimpan huruf kecil agar "Budi" dan "budi" tidak menjadi dua akun. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN_LENGTH)
  .max(USERNAME_MAX_LENGTH)
  .regex(/^[a-z0-9._-]+$/, 'hanya boleh huruf kecil, angka, titik, garis bawah, dan strip')
  .meta({ example: 'budi.admin' });

export const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

export const personNameSchema = z.string().trim().min(1).max(PERSON_NAME_MAX_LENGTH);

export const roleSchema = z.enum(Role);
