import { validateEnv } from './env.schema';

const VALID_ENV = {
  NODE_ENV: 'test',
  PORT: '4000',
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://ojek:ojek@localhost:5432/ojek_desa',
  REDIS_URL: 'redis://localhost:6379',
  LOG_LEVEL: 'debug',
};

describe('validateEnv', () => {
  it('menerima env yang valid dan mengubah PORT menjadi angka', () => {
    const env = validateEnv(VALID_ENV);

    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('test');
    expect(env.LOG_LEVEL).toBe('debug');
  });

  it('memakai nilai bawaan untuk NODE_ENV, PORT, dan LOG_LEVEL bila tidak diisi', () => {
    const { NODE_ENV, PORT, LOG_LEVEL, ...required } = VALID_ENV;
    void [NODE_ENV, PORT, LOG_LEVEL];

    const env = validateEnv(required);

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('gagal dan menyebut nama variabel bila DATABASE_URL hilang', () => {
    const { DATABASE_URL, ...rest } = VALID_ENV;
    void DATABASE_URL;

    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it.each(['abc', '', '0', '70000', '3000.5'])('menolak PORT tidak valid: "%s"', (port) => {
    expect(() => validateEnv({ ...VALID_ENV, PORT: port })).toThrow(/PORT/);
  });

  it('menolak DATABASE_URL yang bukan PostgreSQL', () => {
    expect(() => validateEnv({ ...VALID_ENV, DATABASE_URL: 'mysql://u:p@localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('menolak REDIS_URL yang bukan redis', () => {
    expect(() => validateEnv({ ...VALID_ENV, REDIS_URL: 'http://localhost:6379' })).toThrow(
      /REDIS_URL/,
    );
  });

  it('tidak membocorkan nilai rahasia di pesan error', () => {
    const secret = 'sup3r-s3cret-pw';
    const act = (): unknown =>
      validateEnv({ ...VALID_ENV, DATABASE_URL: `mysql://ojek:${secret}@localhost/db` });

    expect(act).toThrow(/DATABASE_URL/);
    expect(act).not.toThrow(new RegExp(secret));
  });

  it('melaporkan semua variabel yang salah sekaligus', () => {
    const act = (): unknown => validateEnv({ ...VALID_ENV, PORT: 'abc', APP_URL: 'bukan-url' });

    expect(act).toThrow(/PORT/);
    expect(act).toThrow(/APP_URL/);
  });
});
