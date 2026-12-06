import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { EmptyResponseDto } from '../../common/dto/empty-response.dto';
import { Paginated } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import {
  CreateUserBodyDto,
  ListUsersQueryDto,
  ResetPasswordBodyDto,
  UpdateUserBodyDto,
  UserItem,
  UserListResponseDto,
  UserResponseDto,
} from './dto/users.dto';
import { UsersService } from './users.service';

/** Kelola akun dashboard (FR-AUTH-05). Hanya OWNER. */
@ApiTags('users')
@ApiBearerAuth()
@Roles(Role.OWNER)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({
    summary: 'Daftar akun',
    description: 'Dengan paginasi dan filter peran, status aktif, serta pencarian username/nama.',
  })
  @ApiOkResponse({ type: UserListResponseDto })
  list(@Query() query: ListUsersQueryDto): Promise<Paginated<UserItem>> {
    return this.users.list(query);
  }

  @Post()
  @Audit('user.create', 'User')
  @ApiOperation({
    summary: 'Buat akun',
    description:
      'Peran yang bisa diberikan: ADMIN atau COORDINATOR. `canManualDispatch` hanya berlaku ' +
      'untuk ADMIN; untuk peran lain otomatis false.',
  })
  @ApiCreatedResponse({ type: UserResponseDto })
  @ApiConflictResponse({ description: 'Username sudah dipakai (`USERNAME_TAKEN`)' })
  create(@Body() body: CreateUserBodyDto): Promise<UserItem> {
    return this.users.create(body);
  }

  @Patch(':id')
  @Audit('user.update', 'User')
  @ApiOperation({
    summary: 'Ubah akun',
    description:
      'Ubah nama, peran, izin dispatch manual, atau status aktif. Menonaktifkan akun langsung ' +
      'mengakhiri semua sesinya. Akun OWNER hanya bisa diubah namanya.',
  })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiNotFoundResponse({ description: 'User tidak ada (`USER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Dilarang: `CANNOT_DEACTIVATE_SELF`, `OWNER_ACCOUNT_PROTECTED`, atau `USER_HAS_ACTIVE_SHIFT`',
  })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateUserBodyDto,
  ): Promise<UserItem> {
    return this.users.update(actor, id, body);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  @Audit('user.reset_password', 'User')
  @ApiOperation({
    summary: 'Reset password',
    description: 'OWNER menentukan password baru. Semua sesi login user tersebut diakhiri.',
  })
  @ApiOkResponse({ type: EmptyResponseDto })
  @ApiNotFoundResponse({ description: 'User tidak ada (`USER_NOT_FOUND`)' })
  async resetPassword(@Param('id') id: string, @Body() body: ResetPasswordBodyDto): Promise<null> {
    await this.users.resetPassword(id, body.newPassword);
    return null;
  }
}
