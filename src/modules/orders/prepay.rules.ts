import { ServiceType } from '@prisma/client';

export interface PrepayInput {
  service: ServiceType;
  estPurchase: number | null;
  customerMustPrepay: boolean;
  talanganLimit: number;
}

/**
 * FR-ORD-05: order TITIP terkunci sampai admin mencentang "transfer diterima" bila perkiraan belanja
 * **melebihi** batas talangan, atau customer bertanda `mustPrepay`. Layanan lain tidak melibatkan
 * talangan belanja, jadi tidak pernah wajib transfer.
 */
export function isPrepayRequired(input: PrepayInput): boolean {
  if (input.service !== 'TITIP') return false;
  if (input.customerMustPrepay) return true;
  return input.estPurchase !== null && input.estPurchase > input.talanganLimit;
}
