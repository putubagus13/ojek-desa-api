/** Antrean job dispatch: penutupan ronde dan penetapan cepat (PRD 10.2). */
export const DISPATCH_QUEUE = 'dispatch';

export const JOB_CLOSE_ROUND = 'closeRound';
export const JOB_FAST_ASSIGN = 'fastAssign';

export interface RoundJobData {
  roundId: string;
}
