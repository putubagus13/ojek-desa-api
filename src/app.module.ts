import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { ElevationGuard } from './modules/auth/elevation.guard';
import { ActiveShiftGuard } from './common/guards/active-shift.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { AppConfigModule } from './config/config.module';
import { Env } from './config/env.schema';
import { buildLoggerParams } from './config/logger.config';
import { AuditModule } from './modules/audit/audit.module';
import {
  THROTTLER_DEFAULT,
  THROTTLER_LOGIN,
  THROTTLE_WINDOW_MS,
} from './modules/auth/auth.constants';
import { AuthModule } from './modules/auth/auth.module';
import { LOGIN_RATE_LIMIT_KEY } from './modules/auth/login-rate-limit.decorator';
import { CustomersModule } from './modules/customers/customers.module';
import { HealthModule } from './modules/health/health.module';
import { LandmarksModule } from './modules/landmarks/landmarks.module';
import { QueueModule } from './modules/queue/queue.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SettingsModule } from './modules/settings/settings.module';
import { ShiftsModule } from './modules/shifts/shifts.module';
import { TariffModule } from './modules/tariff/tariff.module';
import { UsersModule } from './modules/users/users.module';
import { TelegramModule } from './modules/telegram/telegram.module';
import { ZonesModule } from './modules/zones/zones.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { DriverBotModule } from './modules/driver-bot/driver-bot.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { LocationsModule } from './modules/locations/locations.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';

const reflector = new Reflector();

@Module({
  imports: [
    AppConfigModule,
    ScheduleModule.forRoot(),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        buildLoggerParams({
          NODE_ENV: config.get('NODE_ENV', { infer: true }),
          LOG_LEVEL: config.get('LOG_LEVEL', { infer: true }),
        }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => [
        {
          name: THROTTLER_DEFAULT,
          ttl: THROTTLE_WINDOW_MS,
          limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }),
        },
        {
          // Batas tambahan yang lebih ketat, hanya untuk endpoint bertanda @LoginRateLimit().
          name: THROTTLER_LOGIN,
          ttl: THROTTLE_WINDOW_MS,
          limit: config.get('LOGIN_RATE_LIMIT_PER_MINUTE', { infer: true }),
          skipIf: (context) =>
            !reflector.get<boolean | undefined>(LOGIN_RATE_LIMIT_KEY, context.getHandler()),
        },
      ],
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    ShiftsModule,
    SettingsModule,
    ReportsModule,
    TelegramModule,
    TariffModule,
    ZonesModule,
    LandmarksModule,
    CustomersModule,
    DriversModule,
    DispatchModule,
    DriverBotModule,
    QueueModule,
    LocationsModule,
    OrdersModule,
    HealthModule,
  ],
  providers: [
    // Urutan guard penting: batas laju → login → peran → shift aktif.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ActiveShiftGuard },
    { provide: APP_GUARD, useClass: ElevationGuard },
    // Urutan interceptor penting: yang didaftarkan lebih dulu membungkus yang berikutnya. Envelope
    // harus di luar agar AuditInterceptor melihat hasil mentah handler (mis. `result.id`).
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
