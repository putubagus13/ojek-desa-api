/** Batas Telegram untuk `callback_data` (PRD 8.2). */
export const MAX_CALLBACK_BYTES = 64;

export type DriverCallback =
  | { type: 'ON'; zoneCode: string }
  | { type: 'OFF' }
  | { type: 'BREAK' }
  | { type: 'IDLE_OK' }
  | { type: 'MOVE'; zoneCode: string };

const ZONE_CODE = /^[A-Z0-9]{1,16}$/;

/**
 * Mengurai `callback_data` tombol bot (`on:<zona>`, `off`, `brk`, `idl`, `zn:<zona>`). Masukan datang dari
 * Telegram dan bisa dipalsukan klien, jadi bentuk yang tidak dikenal menghasilkan `null`, bukan galat.
 */
export function parseCallback(data: string): DriverCallback | null {
  if (data === 'off') return { type: 'OFF' };
  if (data === 'brk') return { type: 'BREAK' };
  if (data === 'idl') return { type: 'IDLE_OK' };

  const [action, zoneCode, ...rest] = data.split(':');
  if (rest.length > 0 || zoneCode === undefined || !ZONE_CODE.test(zoneCode)) return null;
  if (action === 'on') return { type: 'ON', zoneCode };
  if (action === 'zn') return { type: 'MOVE', zoneCode };
  return null;
}

/** Membentuk `callback_data`; menolak yang melebihi batas Telegram agar tombol tidak diam-diam gagal. */
export function buildCallback(callback: DriverCallback): string {
  const data = callbackText(callback);
  if (Buffer.byteLength(data, 'utf8') > MAX_CALLBACK_BYTES) {
    throw new RangeError(`callback_data melebihi ${MAX_CALLBACK_BYTES} byte`);
  }
  return data;
}

function callbackText(callback: DriverCallback): string {
  switch (callback.type) {
    case 'ON':
      return `on:${callback.zoneCode}`;
    case 'MOVE':
      return `zn:${callback.zoneCode}`;
    case 'OFF':
      return 'off';
    case 'BREAK':
      return 'brk';
    case 'IDLE_OK':
      return 'idl';
  }
}
