import { Module } from '@nestjs/common';
import { LandmarksModule } from '../landmarks/landmarks.module';
import { SettingsModule } from '../settings/settings.module';
import { TariffController } from './tariff.controller';
import { TariffService } from './tariff.service';

@Module({
  imports: [SettingsModule, LandmarksModule],
  controllers: [TariffController],
  providers: [TariffService],
})
export class TariffModule {}
