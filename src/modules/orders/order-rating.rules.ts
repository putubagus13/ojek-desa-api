import { OrderStatus } from '@prisma/client';

export const MIN_RATING = 1;
export const MAX_RATING = 5;

/**
 * Penilaian customer hanya masuk akal untuk perjalanan yang selesai (FR-ORD-08). Order yang
 * dibatalkan atau belum selesai tidak punya perjalanan untuk dinilai.
 */
export function canRate(status: OrderStatus): boolean {
  return status === 'COMPLETED';
}
