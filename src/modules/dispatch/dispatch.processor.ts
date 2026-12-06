import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DISPATCH_QUEUE, JOB_FAST_ASSIGN, RoundJobData } from '../queue/queue.constants';
import { DispatchCloseService } from './dispatch-close.service';

/**
 * Worker job dispatch. Job hanya membawa `roundId`; keputusan dibaca ulang dari database, dan
 * `DispatchCloseService.close` idempoten, sehingga job ganda, percobaan ulang, atau job yang
 * terlambat setelah restart tidak bisa menetapkan driver dua kali.
 */
@Processor(DISPATCH_QUEUE)
export class DispatchProcessor extends WorkerHost {
  constructor(private readonly closer: DispatchCloseService) {
    super();
  }

  async process(job: Job<RoundJobData>): Promise<void> {
    await this.closer.close(job.data.roundId, job.name === JOB_FAST_ASSIGN ? 'FAST' : 'CLOSE');
  }
}
