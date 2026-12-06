import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { StorageModule } from '../storage/storage.module';
import { TelegramModule } from '../telegram/telegram.module';
import { DriverActivationService } from './driver-activation.service';
import { DriverLiveService } from './driver-live.service';
import { DriverPhotoController } from './driver-photo.controller';
import { DriverPhotoService } from './driver-photo.service';
import { DriverWorkService } from './driver-work.service';
import { DriverRealtimeService } from './driver-realtime.service';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [RealtimeModule, SettingsModule, StorageModule, TelegramModule],
  controllers: [DriversController, DriverPhotoController],
  providers: [
    DriversService,
    DriverLiveService,
    DriverPhotoService,
    DriverRealtimeService,
    DriverActivationService,
    DriverWorkService,
  ],
  exports: [DriversService, DriverActivationService, DriverWorkService, DriverRealtimeService],
})
export class DriversModule {}
