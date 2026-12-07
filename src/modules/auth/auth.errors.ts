import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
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

export const dispatchKeyInvalid = (attemptsLeft: number): ForbiddenException =>
  new ForbiddenException({
    code: ERROR_CODES.DISPATCH_KEY_INVALID,
    message: `Kunci Dispatch salah. Sisa percobaan: ${attemptsLeft}`,
    details: { attemptsLeft },
  });

export const dispatchKeyLocked = (retryAfterSeconds: number): HttpException =>
  new HttpException(
    {
      code: ERROR_CODES.DISPATCH_KEY_LOCKED,
      message:
        'Kunci Dispatch terkunci karena terlalu banyak salah. Coba lagi nanti atau minta OWNER mereset.',
      details: { retryAfterSeconds },
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );

export const dispatchKeyNotSet = (): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.DISPATCH_KEY_NOT_SET,
    message: 'Kunci Dispatch belum diatur. Atur dulu atau minta OWNER mengaturnya.',
  });

export const dispatchKeyNotAllowed = (): ForbiddenException =>
  new ForbiddenException({
    code: ERROR_CODES.DISPATCH_KEY_NOT_ALLOWED,
    message: 'Akun ini tidak punya izin dispatch manual',
  });

export const dispatchKeyWeak = (): BadRequestException =>
  new BadRequestException({
    code: ERROR_CODES.DISPATCH_KEY_WEAK,
    message:
      'PIN terlalu mudah ditebak (angka berulang, urutan, atau pola berulang). Pilih PIN lain.',
  });

export const elevationRequired = (): ForbiddenException =>
  new ForbiddenException({
    code: ERROR_CODES.ELEVATION_REQUIRED,
    message: 'Aksi ini butuh Kunci Dispatch. Buka kunci terlebih dahulu.',
  });

export const elevationInvalid = (): ForbiddenException =>
  new ForbiddenException({
    code: ERROR_CODES.ELEVATION_INVALID,
    message: 'Kunci Dispatch tidak valid. Buka kunci kembali.',
  });

export const elevationExpired = (): ForbiddenException =>
  new ForbiddenException({
    code: ERROR_CODES.ELEVATION_EXPIRED,
    message: 'Kunci Dispatch sudah kedaluwarsa. Buka kunci kembali.',
  });
