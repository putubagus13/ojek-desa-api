import { buildDispatchCallback } from '../dispatch/dispatch-callback';
import { KeyboardButton } from '../dispatch/dispatch.keyboards';
import { buildCallback } from './driver-callback';
import { ZoneOption } from './driver-bot.messages';

/**
 * Tombol setelah order selesai: tetap di zona terakhir (`stay:`), pindah ke zona lain (`zn:`), atau OFF.
 * Tanpa zona terakhir hanya ada pilihan ON di tiap zona.
 */
export function buildCallbackKeyboard(
  current: ZoneOption | null,
  zones: ZoneOption[],
): KeyboardButton[][] {
  const rows: KeyboardButton[][] = [];
  if (current) {
    rows.push([
      {
        text: `Ya, tetap di ${current.name}`,
        callback: buildDispatchCallback({ type: 'STAY', zoneCode: current.code }),
      },
    ]);
  }
  for (const zone of zones.filter((z) => z.code !== current?.code)) {
    rows.push([
      {
        text: current ? `Pindah ke ${zone.name}` : `ON di ${zone.name}`,
        callback: buildCallback({ type: current ? 'MOVE' : 'ON', zoneCode: zone.code }),
      },
    ]);
  }
  rows.push([{ text: 'OFF', callback: buildCallback({ type: 'OFF' }) }]);
  return rows;
}
