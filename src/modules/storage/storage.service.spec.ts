import { ConfigService } from '@nestjs/config';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Env } from '../../config/env.schema';
import { StorageService } from './storage.service';

describe('StorageService', () => {
  let dir: string;
  let storage: StorageService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'storage-spec-'));
    const config = { get: () => dir } as unknown as ConfigService<Env, true>;
    storage = new StorageService(config);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const readAll = async (key: string): Promise<Buffer | null> => {
    const file = await storage.open(key);
    if (!file) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  };

  it('menyimpan dengan nama acak buatan server lalu bisa dibaca kembali', async () => {
    const key = await storage.save('drivers/d1', 'png', Buffer.from('isi'));

    expect(key).toMatch(/^drivers\/d1\/[0-9a-f]{32}\.png$/);
    expect(await readAll(key)).toEqual(Buffer.from('isi'));
    expect((await storage.open(key))?.size).toBe(3);
    expect(await readFile(join(dir, key))).toEqual(Buffer.from('isi'));
  });

  it('dua simpanan tidak pernah memakai kunci yang sama', async () => {
    const a = await storage.save('x', 'jpg', Buffer.from('a'));
    const b = await storage.save('x', 'jpg', Buffer.from('b'));

    expect(a).not.toBe(b);
  });

  it('berkas yang tidak ada → null; menghapus berkas yang tidak ada tidak error', async () => {
    expect(await storage.open('drivers/d1/tidak-ada.jpg')).toBeNull();
    await expect(storage.remove('drivers/d1/tidak-ada.jpg')).resolves.toBeUndefined();
  });

  it('hapus lalu baca → null', async () => {
    const key = await storage.save('x', 'jpg', Buffer.from('a'));

    await storage.remove(key);

    expect(await storage.open(key)).toBeNull();
  });

  it.each(['../rahasia.txt', 'drivers/../../rahasia.txt', '/etc/passwd', '..'])(
    'kunci di luar folder penyimpanan ditolak: %s',
    async (key) => {
      await expect(storage.open(key)).rejects.toThrow('di luar folder');
      await expect(storage.remove(key)).rejects.toThrow('di luar folder');
    },
  );
});
