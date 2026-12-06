import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';

export interface AuditStore {
  before?: unknown;
}

/**
 * Penyimpanan per-request (AsyncLocalStorage) supaya service bisa menitipkan kondisi
 * "sebelum" sebuah perubahan tanpa harus mengenal request HTTP. `AuditInterceptor` membuka
 * konteksnya dan membacanya setelah handler selesai.
 */
@Injectable()
export class AuditContext {
  private readonly storage = new AsyncLocalStorage<AuditStore>();

  run<T>(store: AuditStore, fn: () => T): T {
    return this.storage.run(store, fn);
  }

  /** Aman dipanggil di luar request (mis. seed atau job): tidak melakukan apa-apa. */
  setBefore(before: unknown): void {
    const store = this.storage.getStore();
    if (store) store.before = before;
  }
}
