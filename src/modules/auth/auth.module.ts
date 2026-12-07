import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Env } from '../../config/env.schema';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { ShiftsModule } from '../shifts/shifts.module';
import { ACCESS_TOKEN_TTL_SECONDS } from './auth.constants';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { LoginAttemptsService } from './login-attempts.service';
import { DispatchKeyService } from './dispatch-key.service';
import { ElevationGuard } from './elevation.guard';
import { PasswordService } from './password.service';

@Module({
  imports: [
    PassportModule,
    ShiftsModule,
    RealtimeModule,
    SettingsModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
        signOptions: { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_TTL_SECONDS },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    LoginAttemptsService,
    PasswordService,
    JwtStrategy,
    DispatchKeyService,
    ElevationGuard,
  ],
  // PasswordService dipakai juga oleh modul users (membuat akun dan reset password).
  exports: [PasswordService, DispatchKeyService, ElevationGuard],
})
export class AuthModule {}
