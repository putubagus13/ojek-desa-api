import { parseDispatchCallback } from '../dispatch/dispatch-callback';
import { buildCallbackKeyboard } from './driver-bot.keyboards';
import { parseCallback } from './driver-callback';

const ZONES = [
  { code: 'A', name: 'Zona A' },
  { code: 'B', name: 'Zona B' },
];

describe('buildCallbackKeyboard (setelah order selesai)', () => {
  it('dengan zona terakhir: tetap di zona itu, pindah ke zona lain, dan OFF', () => {
    const rows = buildCallbackKeyboard(ZONES[0] ?? null, ZONES).flat();

    expect(rows.map((b) => b.text)).toEqual(['Ya, tetap di Zona A', 'Pindah ke Zona B', 'OFF']);
    expect(parseDispatchCallback(rows[0]?.callback ?? '')).toEqual({ type: 'STAY', zoneCode: 'A' });
    expect(parseCallback(rows[1]?.callback ?? '')).toEqual({ type: 'MOVE', zoneCode: 'B' });
    expect(parseCallback(rows[2]?.callback ?? '')).toEqual({ type: 'OFF' });
  });

  it('tanpa zona terakhir: ON di tiap zona dan OFF', () => {
    const rows = buildCallbackKeyboard(null, ZONES).flat();

    expect(rows.map((b) => b.text)).toEqual(['ON di Zona A', 'ON di Zona B', 'OFF']);
    expect(parseCallback(rows[0]?.callback ?? '')).toEqual({ type: 'ON', zoneCode: 'A' });
  });
});
