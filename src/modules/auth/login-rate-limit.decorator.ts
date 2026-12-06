import { SetMetadata } from '@nestjs/common';

export const LOGIN_RATE_LIMIT_KEY = 'loginRateLimit';

/**
 * Menandai endpoint yang terkena batas laju login (throttler "login"). Throttler itu
 * dilewati untuk semua endpoint lain; lihat `skipIf` di `AppModule`.
 */
export const LoginRateLimit = (): MethodDecorator => SetMetadata(LOGIN_RATE_LIMIT_KEY, true);
