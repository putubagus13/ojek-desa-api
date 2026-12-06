export interface RedisConnection {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
  /** BullMQ mewajibkan `null` agar worker tidak berhenti saat Redis sebentar putus. */
  maxRetriesPerRequest: null;
}

const DEFAULT_REDIS_PORT = 6379;

/**
 * Mengubah `REDIS_URL` menjadi opsi koneksi BullMQ. `redis://user:pass@host:6379/2` → host, port,
 * kredensial, dan nomor database (path); `rediss://` mengaktifkan TLS.
 */
export function redisConnectionFromUrl(url: string): RedisConnection {
  const parsed = new URL(url);
  const db = parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : undefined;
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : DEFAULT_REDIS_PORT,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isInteger(db) ? db : undefined,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
