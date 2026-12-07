import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { ServiceHoursService } from './service-hours.service';

@Module({
  imports: [SettingsModule],
  providers: [ServiceHoursService],
  exports: [ServiceHoursService],
})
export class ServiceHoursModule {}
