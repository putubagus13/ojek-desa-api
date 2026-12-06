import { SetMetadata } from '@nestjs/common';

export const AUDIT_KEY = 'audit';

export interface AuditMetadata {
  action?: string;
  entity?: string;
  skip?: boolean;
}

/**
 * Memberi nama aksi dan entity yang terbaca manusia untuk audit log, mis.
 * `@Audit('user.create', 'User')`. Tanpa ini, aksi tetap tercatat dengan nama rute.
 */
export const Audit = (action: string, entity: string): MethodDecorator =>
  SetMetadata<string, AuditMetadata>(AUDIT_KEY, { action, entity });

/**
 * Melewati pencatatan otomatis. Hanya untuk aksi yang sudah dicatat eksplisit oleh service
 * (mis. logout), supaya tidak tercatat dua kali.
 */
export const SkipAudit = (): MethodDecorator =>
  SetMetadata<string, AuditMetadata>(AUDIT_KEY, { skip: true });
