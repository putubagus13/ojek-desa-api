import { z } from 'zod';
import { paginationMetaSchema } from './pagination';

/**
 * Skema respons sukses `{ data }`. Dipakai di DTO respons supaya Swagger (dan tipe yang
 * di-generate frontend) menggambarkan bentuk asli yang dikirim `ResponseEnvelopeInterceptor`.
 */
export function envelope<T extends z.ZodType>(data: T): z.ZodObject<{ data: T }> {
  return z.object({ data });
}

/** Skema respons daftar berpaginasi `{ data: [...], meta }`. */
export function paginatedEnvelope<T extends z.ZodType>(
  item: T,
): z.ZodObject<{ data: z.ZodArray<T>; meta: typeof paginationMetaSchema }> {
  return z.object({ data: z.array(item), meta: paginationMetaSchema });
}
