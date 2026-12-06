import { redisConnectionFromUrl } from './redis-connection';

describe('redisConnectionFromUrl', () => {
  it('URL sederhana memakai port bawaan dan tanpa kredensial', () => {
    expect(redisConnectionFromUrl('redis://localhost')).toEqual({
      host: 'localhost',
      port: 6379,
      username: undefined,
      password: undefined,
      db: undefined,
      tls: undefined,
      maxRetriesPerRequest: null,
    });
  });

  it('membaca port, kredensial (dengan karakter khusus), dan nomor database', () => {
    expect(redisConnectionFromUrl('redis://app:p%40ss%3Aw@redis.internal:6380/15')).toMatchObject({
      host: 'redis.internal',
      port: 6380,
      username: 'app',
      password: 'p@ss:w',
      db: 15,
    });
  });

  it('rediss:// mengaktifkan TLS', () => {
    expect(redisConnectionFromUrl('rediss://r.example.com:6380').tls).toEqual({});
  });

  it('jalur bukan angka diabaikan, bukan menjadi NaN', () => {
    expect(redisConnectionFromUrl('redis://localhost/abc').db).toBeUndefined();
  });

  it('selalu mematikan batas percobaan ulang per perintah (syarat worker BullMQ)', () => {
    expect(redisConnectionFromUrl('redis://localhost').maxRetriesPerRequest).toBeNull();
  });
});
