import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { createReadStream, ReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Env } from '../../config/env.schema';

const KEY_RANDOM_BYTES = 16;

export interface StoredFile {
  stream: ReadStream;
  size: number;
}

/**
 * Penyimpanan berkas di disk lokal. Kunci berkas dibuat server (folder + nama acak), tidak pernah
 * dari masukan pengguna, dan setiap jalur dipastikan tetap di dalam `UPLOAD_DIR` supaya kunci
 * yang rusak di database tidak bisa membaca atau menghapus berkas lain.
 */
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(config: ConfigService<Env, true>) {
    this.root = resolve(config.get('UPLOAD_DIR', { infer: true }));
  }

  /** Menyimpan berkas dan mengembalikan kuncinya, mis. `drivers/<id>/<acak>.jpg`. */
  async save(folder: string, extension: string, content: Buffer): Promise<string> {
    const key = `${folder}/${randomBytes(KEY_RANDOM_BYTES).toString('hex')}.${extension}`;
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, { flag: 'wx' });
    return key;
  }

  /** Membuka berkas untuk dibaca; `null` bila tidak ada (mis. terhapus manual). */
  async open(key: string): Promise<StoredFile | null> {
    const path = this.pathOf(key);
    try {
      const info = await stat(path);
      return { stream: createReadStream(path), size: info.size };
    } catch {
      return null;
    }
  }

  /** Menghapus berkas; tidak error bila sudah tidak ada. */
  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  private pathOf(key: string): string {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep))
      throw new Error('Kunci berkas di luar folder penyimpanan');
    return path;
  }
}
