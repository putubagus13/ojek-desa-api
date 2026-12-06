import { Module } from '@nestjs/common';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  controllers: [SettingsController],
  providers: [SettingsService],
  // Dipakai modul tarif (dan nanti dispatch, order) untuk membaca nilai pengaturan terkini.
  exports: [SettingsService],
})
export class SettingsModule {}
