import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { SkipAudit } from '../../common/decorators/audit.decorator';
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
  AccessTokenResult,
  LoginBodyDto,
  LoginResponseDto,
  LoginResult,
  MeResponseDto,
  MeResult,
  RefreshResponseDto,
} from './dto/auth.dto';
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
}
