import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { TariffController } from './tariff.controller';
import { TariffService } from './tariff.service';

@Module({
  imports: [SettingsModule],
  controllers: [TariffController],
  providers: [TariffService],
})
export class TariffModule {}
