import { UnauthorizedException } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';

export const invalidCredentials = (): UnauthorizedException =>
  new UnauthorizedException({
    code: ERROR_CODES.INVALID_CREDENTIALS,
    message: 'Username atau password salah',
  });

export const invalidRefreshToken = (): UnauthorizedException =>
  new UnauthorizedException({
    code: ERROR_CODES.REFRESH_TOKEN_INVALID,
    message: 'Sesi tidak valid atau sudah berakhir. Silakan login kembali.',
  });
