import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../constants/pagination.constants';

/** Query paginasi standar (`?page=1&pageSize=20`) untuk semua endpoint daftar. */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

export const paginationMetaSchema = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

/**
 * Hasil daftar berpaginasi. Controller mengembalikan ini; `ResponseEnvelopeInterceptor`
 * mengubahnya menjadi `{ data: items, meta }`.
 */
export class Paginated<T> {
  constructor(
    readonly items: T[],
    readonly meta: PaginationMeta,
  ) {}
}

export function toSkipTake({ page, pageSize }: PaginationQuery): { skip: number; take: number } {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export function toPaginated<T>(items: T[], total: number, query: PaginationQuery): Paginated<T> {
  const totalPages = Math.ceil(total / query.pageSize);
  return new Paginated(items, { page: query.page, pageSize: query.pageSize, total, totalPages });
}
