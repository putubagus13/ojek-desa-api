import { Injectable } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { ServiceHours, isServiceOpen } from './service-hours.rules';

/** Jam layanan dari pengaturan (`service.openAt`, `service.closeAt`, `app.timezone`). */
@Injectable()
export class ServiceHoursService {
  constructor(private readonly settings: SettingsService) {}

  async hours(): Promise<ServiceHours> {
    const values = await this.settings.getValues();
    return {
      openAt: values['service.openAt'],
      closeAt: values['service.closeAt'],
      timeZone: values['app.timezone'],
    };
  }

  async isOpen(now = new Date()): Promise<boolean> {
    return isServiceOpen(now, await this.hours());
  }
}
