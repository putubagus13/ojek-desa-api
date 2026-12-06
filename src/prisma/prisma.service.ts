import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Satu-satunya pintu akses database. Service lain menyuntikkan ini, controller tidak boleh.
 * Koneksi dibuka saat modul start supaya kegagalan DB terdeteksi sejak awal, dan ditutup
 * saat shutdown agar tidak ada koneksi menggantung.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
