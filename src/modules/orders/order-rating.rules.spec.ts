import { OrderStatus } from '@prisma/client';
import { canRate } from './order-rating.rules';

describe('canRate', () => {
  it('hanya order COMPLETED yang boleh dinilai', () => {
    expect(canRate('COMPLETED')).toBe(true);
  });

  it.each([
    'NEW',
    'CONFIRMED',
    'WAITING_DRIVER',
    'ASSIGNED',
    'HEADING_PICKUP',
    'ON_TRIP',
    'CANCELLED',
  ] as OrderStatus[])('%s tidak boleh dinilai', (status) => {
    expect(canRate(status)).toBe(false);
  });
});
