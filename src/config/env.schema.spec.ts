import { validateEnv } from './env.schema';

const VALID_ENV = {
  NODE_ENV: 'test',
  PORT: '4000',
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://ojek:ojek@localhost:5432/ojek_desa',
  REDIS_URL: 'redis://localhost:6379',
  LOG_LEVEL: 'debug',
  JWT_ACCESS_SECRET: 'a-test-secret-that-is-long-enough-123',
};

describe('validateEnv (autentikasi dan jaringan)', () => {
  it('memakai nilai bawaan untuk TRUST_PROXY dan batas rate limit', () => {
    const env = validateEnv(VALID_ENV);

    expect(env.TRUST_PROXY).toBe(false);
    expect(env.RATE_LIMIT_PER_MINUTE).toBe(120);
    expect(env.LOGIN_RATE_LIMIT_PER_MINUTE).toBe(20);
  });

  it('gagal dan menyebut JWT_ACCESS_SECRET bila hilang', () => {
    const { JWT_ACCESS_SECRET, ...rest } = VALID_ENV;
    void JWT_ACCESS_SECRET;

    expect(() => validateEnv(rest)).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('menolak JWT_ACCESS_SECRET yang terlalu pendek, tanpa membocorkan nilainya', () => {
    const act = (): unknown => validateEnv({ ...VALID_ENV, JWT_ACCESS_SECRET: 'pendek-sekali' });

    expect(act).toThrow(/JWT_ACCESS_SECRET/);
    expect(act).not.toThrow(/pendek-sekali/);
  });

  it('menolak secret placeholder "change-me" di production, tapi mengizinkannya di development', () => {
    const placeholder = 'change-me-change-me-change-me-change-me';

    expect(() =>
      validateEnv({ ...VALID_ENV, NODE_ENV: 'production', JWT_ACCESS_SECRET: placeholder }),
    ).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      validateEnv({ ...VALID_ENV, NODE_ENV: 'development', JWT_ACCESS_SECRET: placeholder }),
    ).not.toThrow();
  });

  it.each([
    ['true', true],
    ['false', false],
    ['1', 1],
    ['2', 2],
  ])('TRUST_PROXY "%s" menjadi %p', (raw, expected) => {
    expect(validateEnv({ ...VALID_ENV, TRUST_PROXY: raw }).TRUST_PROXY).toBe(expected);
  });

  it.each(['yes', '-1', '1.5', 'loopback'])('menolak TRUST_PROXY tidak valid: "%s"', (raw) => {
    expect(() => validateEnv({ ...VALID_ENV, TRUST_PROXY: raw })).toThrow(/TRUST_PROXY/);
  });

  it.each(['0', '-5', 'abc'])('menolak batas rate limit tidak valid: "%s"', (raw) => {
    expect(() => validateEnv({ ...VALID_ENV, RATE_LIMIT_PER_MINUTE: raw })).toThrow(
      /RATE_LIMIT_PER_MINUTE/,
    );
    expect(() => validateEnv({ ...VALID_ENV, LOGIN_RATE_LIMIT_PER_MINUTE: raw })).toThrow(
      /LOGIN_RATE_LIMIT_PER_MINUTE/,
    );
  });
});

describe('validateEnv (routing)', () => {
  it('memakai OSRM publik sebagai bawaan (hanya untuk pengembangan)', () => {
    const env = validateEnv(VALID_ENV);

    expect(env.ROUTING_PROVIDER).toBe('osrm');
    expect(env.ROUTING_BASE_URL).toBe('https://router.project-osrm.org');
  });

  it('menerima OSRM milik sendiri di jaringan internal', () => {
    const env = validateEnv({ ...VALID_ENV, ROUTING_BASE_URL: 'http://osrm:5000' });

    expect(env.ROUTING_BASE_URL).toBe('http://osrm:5000');
  });

  it('menerima provider maps (gateway peta sendiri)', () => {
    const env = validateEnv({
      ...VALID_ENV,
      ROUTING_PROVIDER: 'maps',
      ROUTING_BASE_URL: 'https://maps.example',
    });

    expect(env.ROUTING_PROVIDER).toBe('maps');
  });

  it('tidak punya pilihan mode: mode motor tetap di kode, ROUTING_MODE=car tidak berpengaruh', () => {
    const env = validateEnv({ ...VALID_ENV, ROUTING_PROVIDER: 'maps', ROUTING_MODE: 'car' });

    expect(env).not.toHaveProperty('ROUTING_MODE');
  });

  it.each(['ors', 'google', ''])(
    'menolak ROUTING_PROVIDER yang belum didukung: "%s"',
    (provider) => {
      expect(() => validateEnv({ ...VALID_ENV, ROUTING_PROVIDER: provider })).toThrow(
        /ROUTING_PROVIDER/,
      );
    },
  );

  it.each(['bukan-url', 'ftp://osrm.local', ''])(
    'menolak ROUTING_BASE_URL tidak valid: "%s"',
    (url) => {
      expect(() => validateEnv({ ...VALID_ENV, ROUTING_BASE_URL: url })).toThrow(
        /ROUTING_BASE_URL/,
      );
    },
  );
});

describe('validateEnv (bot Telegram dan unggahan)', () => {
  const TOKEN = '123456789:AAE-abc_DEF123';
  const SECRET = 'rahasia-webhook-0123456789';

  it('bot nonaktif bila token kosong; bawaan polling dan folder uploads', () => {
    const env = validateEnv(VALID_ENV);

    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(env.TELEGRAM_MODE).toBe('polling');
    expect(env.UPLOAD_DIR).toBe('uploads');
  });

  it('nilai kosong (`TELEGRAM_BOT_TOKEN=`) dianggap tidak diisi: bot nonaktif, bukan galat', () => {
    const env = validateEnv({ ...VALID_ENV, TELEGRAM_BOT_TOKEN: '', TELEGRAM_WEBHOOK_SECRET: '' });

    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(env.TELEGRAM_WEBHOOK_SECRET).toBeUndefined();
  });

  it('mode polling cukup dengan token', () => {
    expect(validateEnv({ ...VALID_ENV, TELEGRAM_BOT_TOKEN: TOKEN }).TELEGRAM_BOT_TOKEN).toBe(TOKEN);
  });

  it('mode webhook dengan token wajib punya secret', () => {
    const env = { ...VALID_ENV, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook' };

    expect(() => validateEnv(env)).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
    expect(validateEnv({ ...env, TELEGRAM_WEBHOOK_SECRET: SECRET }).TELEGRAM_WEBHOOK_SECRET).toBe(
      SECRET,
    );
  });

  it.each(['tidak-valid', '123456789', ':rahasiaXYZ', '12 34:abc'])(
    'menolak token yang bentuknya salah, tanpa membocorkan nilainya: "%s"',
    (token) => {
      const act = (): unknown => validateEnv({ ...VALID_ENV, TELEGRAM_BOT_TOKEN: token });

      expect(act).toThrow(/TELEGRAM_BOT_TOKEN/);
      expect(act).not.toThrow(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    },
  );

  it.each(['pendek', 'mengandung/garis/miring/0123456789', 'spasi di tengah 0123456789'])(
    'menolak secret webhook yang tidak aman untuk path: "%s"',
    (secret) => {
      expect(() => validateEnv({ ...VALID_ENV, TELEGRAM_WEBHOOK_SECRET: secret })).toThrow(
        /TELEGRAM_WEBHOOK_SECRET/,
      );
    },
  );

  it('id grup order: angka (negatif untuk grup), kosong dianggap tidak diisi, bentuk lain ditolak', () => {
    expect(
      validateEnv({ ...VALID_ENV, TELEGRAM_ORDER_GROUP_ID: '-1005707372123' })
        .TELEGRAM_ORDER_GROUP_ID,
    ).toBe(-1005707372123);
    expect(
      validateEnv({ ...VALID_ENV, TELEGRAM_ORDER_GROUP_ID: '' }).TELEGRAM_ORDER_GROUP_ID,
    ).toBeUndefined();
    for (const bad of ['grup', '-100abc', '12', '1.5', '@grup']) {
      expect(() => validateEnv({ ...VALID_ENV, TELEGRAM_ORDER_GROUP_ID: bad })).toThrow(
        /TELEGRAM_ORDER_GROUP_ID/,
      );
    }
  });

  it('QUEUE_PREFIX bawaan ojek-desa dan tidak boleh kosong', () => {
    expect(validateEnv(VALID_ENV).QUEUE_PREFIX).toBe('ojek-desa');
    expect(() => validateEnv({ ...VALID_ENV, QUEUE_PREFIX: '' })).toThrow(/QUEUE_PREFIX/);
  });

  it('menolak TELEGRAM_MODE yang tidak dikenal', () => {
    expect(() => validateEnv({ ...VALID_ENV, TELEGRAM_MODE: 'sse' })).toThrow(/TELEGRAM_MODE/);
  });
});

describe('validateEnv (secret elevation)', () => {
  it('opsional: kosong atau tidak diisi berarti memakai kunci turunan', () => {
    expect(validateEnv(VALID_ENV).JWT_ELEVATION_SECRET).toBeUndefined();
    expect(
      validateEnv({ ...VALID_ENV, JWT_ELEVATION_SECRET: '' }).JWT_ELEVATION_SECRET,
    ).toBeUndefined();
  });

  it('bila diisi minimal 32 karakter, tanpa membocorkan nilainya saat ditolak', () => {
    const secret = 'cukup-panjang-untuk-elevation-abcdef';

    expect(validateEnv({ ...VALID_ENV, JWT_ELEVATION_SECRET: secret }).JWT_ELEVATION_SECRET).toBe(
      secret,
    );
    const act = (): unknown => validateEnv({ ...VALID_ENV, JWT_ELEVATION_SECRET: 'pendek-sekali' });
    expect(act).toThrow(/JWT_ELEVATION_SECRET/);
    expect(act).not.toThrow(/pendek-sekali/);
  });
});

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
