export const REDACTED = '[REDACTED]';

const MAX_DEPTH = 6;
const MAX_STRING_LENGTH = 500;

/**
 * Nama field yang nilainya disensor. `pin` dicocokkan persis (bukan potongan kata) supaya
 * field seperti `shippingNote` tidak ikut tersensor.
 */
const SENSITIVE_KEY = /password|passwd|secret|token|hash|^pin$/i;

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
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_KEY.test(key) ? REDACTED : redactSensitive(item, depth + 1),
    ]),
  );
}

function truncate(text: string): string {
  return text.length > MAX_STRING_LENGTH ? `${text.slice(0, MAX_STRING_LENGTH)}…` : text;
}
