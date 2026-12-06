import { Global, Module } from '@nestjs/common';
import { AuditContext } from './audit-context';
import { AuditService } from './audit.service';

@Global()
@Module({
  providers: [AuditService, AuditContext],
  exports: [AuditService, AuditContext],
})
export class AuditModule {}
