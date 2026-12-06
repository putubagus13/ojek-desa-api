import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from './envelope';

/** Respons sukses tanpa data: `{ data: null }`. */
export class EmptyResponseDto extends createZodDto(envelope(z.null())) {}
