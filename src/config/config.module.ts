import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './env.schema';

/** Memuat `.env` sekali dan memvalidasinya dengan zod; tersedia global lewat ConfigService. */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv })],
})
export class AppConfigModule {}
