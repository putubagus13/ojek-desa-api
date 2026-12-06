import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/decorators/audit.decorator';
import { AnyRole } from '../../common/decorators/roles.decorator';
import { QuoteBodyDto, QuoteResponseDto, QuoteResult } from './dto/tariff.dto';
import { TariffService } from './tariff.service';

@ApiTags('tariff')
@ApiBearerAuth()
@Controller('tariff')
export class TariffController {
  constructor(private readonly tariff: TariffService) {}

  // Perhitungan murni tanpa mengubah data, jadi tidak perlu memenuhi audit log di setiap quote.
  @Post('quote')
  @AnyRole()
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hitung tarif',
    description:
      'Menghitung tarif memakai pengaturan tarif terkini. Jarak diambil dari pasangan patokan ' +
      '(`pickupLandmarkId` + `dropLandmarkId`) atau diketik manual (`distanceMeters`) untuk titik bebas. ' +
      'Mengembalikan tarif akhir, apakah luar zona, dan rincian perhitungannya.',
  })
  @ApiOkResponse({ type: QuoteResponseDto })
  quote(@Body() body: QuoteBodyDto): Promise<QuoteResult> {
    return this.tariff.quote(body);
  }
}
