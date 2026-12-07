import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Audit, SkipAudit } from '../../common/decorators/audit.decorator';
import { RequireActiveShift } from '../../common/decorators/require-active-shift.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { EmptyResponseDto } from '../../common/dto/empty-response.dto';
import { AnyRole } from '../../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Env } from '../../config/env.schema';
import { REFRESH_COOKIE_NAME } from './auth.constants';
import { invalidRefreshToken } from './auth.errors';
import { AuthService } from './auth.service';
import {
  ElevateBodyDto,
  ElevationResponseDto,
  ElevationResult,
  SetDispatchKeyBodyDto,
  AccessTokenResult,
  LoginBodyDto,
  LoginResponseDto,
  LoginResult,
  MeResponseDto,
  MeResult,
  RefreshResponseDto,
} from './dto/auth.dto';
import { DispatchKeyService } from './dispatch-key.service';
import { LoginRateLimit } from './login-rate-limit.decorator';
import { clearRefreshCookieOptions, refreshCookieOptions } from './refresh-cookie';

type CookieJar = Record<string, string | undefined> | undefined;

/** Controller tipis: validasi → service → respons. Cookie refresh token diatur di sini. */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly isProduction: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly dispatchKeys: DispatchKeyService,
    config: ConfigService<Env, true>,
  ) {
    this.isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  @Public()
  @LoginRateLimit()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login',
    description:
      'Menukar username dan password dengan access token (JWT, 15 menit). Refresh token (7 hari) ' +
      'dikirim sebagai cookie httpOnly `refresh_token`. 5 kali gagal dalam 15 menit untuk kombinasi ' +
      'username + IP yang sama mengunci login sementara (429 `LOGIN_LOCKED`).',
  })
  @ApiOkResponse({ type: LoginResponseDto, description: 'Login berhasil' })
  @ApiUnauthorizedResponse({ description: 'Username atau password salah (`INVALID_CREDENTIALS`)' })
  @ApiTooManyRequestsResponse({ description: 'Login terkunci sementara (`LOGIN_LOCKED`)' })
  async login(
    @Body() body: LoginBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResult> {
    const { refreshToken, ...result } = await this.auth.login(body, req.ip);
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions(this.isProduction));
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_COOKIE_NAME)
  @ApiOperation({
    summary: 'Perbarui access token',
    description:
      'Memakai cookie `refresh_token`. Refresh token dirotasi: cookie lama langsung tidak berlaku ' +
      'dan cookie baru dikirim. Memakai ulang token lama mencabut semua sesi user tersebut.',
  })
  @ApiOkResponse({ type: RefreshResponseDto, description: 'Access token baru' })
  @ApiUnauthorizedResponse({ description: 'Refresh token tidak valid (`REFRESH_TOKEN_INVALID`)' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenResult> {
    const rawToken = (req.cookies as CookieJar)?.[REFRESH_COOKIE_NAME];
    if (!rawToken) throw invalidRefreshToken();

    const { refreshToken, ...result } = await this.auth.refresh(rawToken, req.ip);
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions(this.isProduction));
    return result;
  }

  @AnyRole()
  @SkipAudit()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Logout',
    description: 'Mencabut refresh token perangkat ini dan menghapus cookie-nya.',
  })
  @ApiOkResponse({ type: EmptyResponseDto, description: 'Logout berhasil' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<null> {
    const rawToken = (req.cookies as CookieJar)?.[REFRESH_COOKIE_NAME];
    await this.auth.logout(user, rawToken, req.ip);
    res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions(this.isProduction));
    return null;
  }

  @AnyRole()
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Profil user yang sedang login',
    description:
      'Mengembalikan profil, izin, dan shift aktif milik user ini (null bila tidak bertugas).',
  })
  @ApiOkResponse({ type: MeResponseDto, description: 'Profil dan izin' })
  me(@CurrentUser() user: AuthenticatedUser): Promise<MeResult> {
    return this.auth.me(user);
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @RequireActiveShift()
  @LoginRateLimit()
  @Audit('auth.elevate', 'User')
  @Post('elevate')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Buka Kunci Dispatch (elevation token)',
    description:
      'Menukar PIN 6 digit dengan elevation token (scope `dispatch:manual`, berlaku `auth.elevationMinutes`, bawaan 10 menit). ' +
      'Kirim token di header `X-Elevation-Token` pada aksi dispatch manual; simpan hanya di memori klien. ' +
      'Hanya OWNER atau ADMIN berizin dispatch manual (ADMIN juga harus sedang bertugas). 5 kali PIN salah mengunci ' +
      'kunci 15 menit dan OWNER mendapat event `auth.dispatch_key_locked`.',
  })
  @ApiOkResponse({ type: ElevationResponseDto })
  @ApiForbiddenResponse({
    description:
      'PIN salah (`DISPATCH_KEY_INVALID`, `details.attemptsLeft`) atau tanpa izin (`DISPATCH_KEY_NOT_ALLOWED`)',
  })
  @ApiTooManyRequestsResponse({
    description: 'Kunci terkunci (`DISPATCH_KEY_LOCKED`, `details.retryAfterSeconds`)',
  })
  elevate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ElevateBodyDto,
    @Req() req: Request,
  ): Promise<ElevationResult> {
    return this.dispatchKeys.elevate(user, body.pin, req.ip);
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @LoginRateLimit()
  @Audit('auth.dispatch_key_set', 'User')
  @Put('dispatch-key')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Atur atau ganti Kunci Dispatch sendiri',
    description:
      'Butuh password akun. PIN 6 digit, PIN sepele (`123456`, `111111`, …) ditolak. Mengganti PIN langsung mematikan ' +
      'elevation token yang sedang berlaku. Hanya akun berizin dispatch manual.',
  })
  @ApiOkResponse({ type: EmptyResponseDto })
  async setDispatchKey(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SetDispatchKeyBodyDto,
  ): Promise<null> {
    await this.dispatchKeys.setOwn(user, body.password, body.newPin);
    return null;
  }
}
