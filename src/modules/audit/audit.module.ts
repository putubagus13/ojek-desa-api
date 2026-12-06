import { Global, Module } from '@nestjs/common';
import { AuditContext } from './audit-context';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

@Global()
@Module({
  controllers: [AuditController],
  providers: [AuditService, AuditContext],
  exports: [AuditService, AuditContext],
})
export class AuditModule {}
