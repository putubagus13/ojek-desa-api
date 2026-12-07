import {
  closeReminderMessage,
  closedNotice,
  idleQuestionMessage,
  serviceClosedRefusal,
} from './driver-jobs.messages';

describe('pesan job driver', () => {
  it('pertanyaan standby menyebut batas jawab dan akibatnya', () => {
    const text = idleQuestionMessage(10);

    expect(text).toContain('dalam 10 menit');
    expect(text).toContain('tidak merespons');
  });

  it('pengingat tutup berbeda untuk driver yang sedang mengantar', () => {
    expect(closeReminderMessage('21:00', false)).toContain('15 menit lagi');
    expect(closeReminderMessage('21:00', true)).toContain('Selesaikan order');
    expect(closeReminderMessage('21:00', true)).not.toContain('15 menit lagi');
  });

  it('pesan tutup dan penolakan ON memuat jam layanan', () => {
    expect(closedNotice('05:30')).toContain('05:30');
    const refusal = serviceClosedRefusal({
      openAt: '05:30',
      closeAt: '21:00',
      timeZone: 'Asia/Jakarta',
    });

    expect(refusal).toContain('05:30–21:00');
  });
});
