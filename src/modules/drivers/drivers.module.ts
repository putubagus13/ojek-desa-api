import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { StorageModule } from '../storage/storage.module';
import { DriverLiveService } from './driver-live.service';
import { DriverPhotoController } from './driver-photo.controller';
import { DriverPhotoService } from './driver-photo.service';
import { DriverRealtimeService } from './driver-realtime.service';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [RealtimeModule, SettingsModule, StorageModule],
  controllers: [DriversController, DriverPhotoController],
  providers: [DriversService, DriverLiveService, DriverPhotoService, DriverRealtimeService],
  exports: [DriversService, DriverRealtimeService],
})
export class DriversModule {}
