import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../constants/pagination.constants';
import { Paginated, paginationQuerySchema, toPaginated, toSkipTake } from './pagination';

describe('paginationQuerySchema', () => {
  it('memakai page 1 dan ukuran bawaan bila tidak diisi', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it('mengubah string query menjadi angka', () => {
    expect(paginationQuerySchema.parse({ page: '3', pageSize: '50' })).toEqual({
      page: 3,
      pageSize: 50,
    });
  });

  it.each([
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { pageSize: '0' },
    { pageSize: String(MAX_PAGE_SIZE + 1) },
    { page: 'abc' },
  ])('menolak nilai tidak valid: %j', (query) => {
    expect(paginationQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('toSkipTake', () => {
  it('menghitung offset dari halaman dan ukuran', () => {
    expect(toSkipTake({ page: 1, pageSize: 20 })).toEqual({ skip: 0, take: 20 });
    expect(toSkipTake({ page: 3, pageSize: 20 })).toEqual({ skip: 40, take: 20 });
  });
});

describe('toPaginated', () => {
  it('membawa item dan meta termasuk total halaman', () => {
    const result = toPaginated(['a', 'b'], 45, { page: 2, pageSize: 20 });

    expect(result).toBeInstanceOf(Paginated);
    expect(result.items).toEqual(['a', 'b']);
    expect(result.meta).toEqual({ page: 2, pageSize: 20, total: 45, totalPages: 3 });
  });

  it('melaporkan 0 halaman bila data kosong', () => {
    expect(toPaginated([], 0, { page: 1, pageSize: 20 }).meta.totalPages).toBe(0);
  });
});
