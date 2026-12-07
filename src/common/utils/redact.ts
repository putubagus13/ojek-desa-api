import { maskPhone } from './phone';

export const REDACTED = '[REDACTED]';

const MAX_DEPTH = 6;
const MAX_STRING_LENGTH = 500;

/**
 * Nama field yang nilainya disensor. `pin` (juga `newPin`, `currentPin`) dicocokkan persis, bukan
 * sebagai potongan kata, supaya field seperti `shippingNote` tidak ikut tersensor.
 */
const SENSITIVE_KEY = /password|passwd|secret|token|hash|^(new|current|old)?pin$/i;

/** Nomor telepon/WhatsApp: disamarkan sebagian (`62812****789`) agar audit tetap bisa ditelusuri tanpa membuka nomor utuh. */
const PHONE_KEY = /phone|whatsapp|^wa$/i;

/** Alamat/lokasi bebas ketik milik customer tidak dicatat di audit (NFR-05). */
const ADDRESS_KEY = /^(text|address|alamat|pickuptext|droptext)$/i;

/**
 * Menyalin nilai untuk dicatat di audit log: field sensitif disensor, string panjang
 * dipotong, dan kedalaman dibatasi. Audit harus ringkas dan tidak boleh memuat kredensial.
 */
export function redactSensitive(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return truncate(value);
  if (typeof value !== 'object' || value === null) return value;
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, depth + 1));

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, redactEntry(key, item, depth)]),
  );
}

function redactEntry(key: string, item: unknown, depth: number): unknown {
  if (SENSITIVE_KEY.test(key) || ADDRESS_KEY.test(key)) return REDACTED;
  if (PHONE_KEY.test(key)) return typeof item === 'string' ? maskPhone(item) : REDACTED;
  return redactSensitive(item, depth + 1);
}

function truncate(text: string): string {
  return text.length > MAX_STRING_LENGTH ? `${text.slice(0, MAX_STRING_LENGTH)}…` : text;
}
