import { randomBytes } from 'node:crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { hashPassword, verifyPassword } from './password-hash';

@Injectable()
export class PasswordService implements OnModuleInit {
  /** Hash acak yang dibuat saat start, untuk menyamakan waktu respons login (lihat `burn`). */
  private decoyHash = '';

  async onModuleInit(): Promise<void> {
    this.decoyHash = await hashPassword(randomBytes(16).toString('hex'));
  }

  hash(plain: string): Promise<string> {
    return hashPassword(plain);
  }

  verify(hash: string, plain: string): Promise<boolean> {
    return verifyPassword(hash, plain);
  }

  /**
   * Dipanggil saat username tidak ditemukan supaya waktu respons sama dengan username yang
   * ada; tanpa ini penyerang bisa mengetahui username mana yang terdaftar dari kecepatan respons.
   */
  async burn(plain: string): Promise<void> {
    await verifyPassword(this.decoyHash, plain);
  }
}
