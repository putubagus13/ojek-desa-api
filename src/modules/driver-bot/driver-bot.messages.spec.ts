import { DriverWorkStatus } from '@prisma/client';
import { MenuDriver, ZoneOption, buildMenu, statusLine } from './driver-bot.messages';
import { MAX_CALLBACK_BYTES, parseCallback } from './driver-callback';

const ZONES: ZoneOption[] = [
  { code: 'A', name: 'Zona A' },
  { code: 'B', name: 'Zona B' },
  { code: 'C', name: 'Zona C' },
];
const driver = (
  workStatus: DriverWorkStatus,
  zone: ZoneOption | null = null,
  waitingMinutes: number | null = null,
): MenuDriver => ({
  name: 'Made',
  workStatus,
  zone,
  waitingMinutes,
});
const labels = (menu: ReturnType<typeof buildMenu>): string[] =>
  menu.rows.flat().map((b) => b.text);

describe('statusLine', () => {
  it('READY menyebut zona dan lama menunggu', () => {
    expect(statusLine(driver('READY', ZONES[0] ?? null, 12))).toBe(
      'Status: ON di Zona A, menunggu 12 menit',
    );
    expect(statusLine(driver('READY', ZONES[0] ?? null))).toBe('Status: ON di Zona A');
  });

  it.each([
    ['OFF', 'Status: OFF'],
    ['BREAK', 'Status: istirahat'],
    ['BUSY', 'Status: sedang mengantar order'],
  ] as const)('%s', (status, expected) => {
    expect(statusLine(driver(status))).toBe(expected);
  });
});

describe('buildMenu', () => {
  it('OFF: satu tombol ON per zona, tanpa tombol lain', () => {
    const menu = buildMenu(driver('OFF'), ZONES);

    expect(labels(menu)).toEqual(['ON di Zona A', 'ON di Zona B', 'ON di Zona C']);
    expect(menu.rows.map((row) => row.length)).toEqual([2, 1]);
  });

  it('READY: Istirahat dan OFF, serta pindah ke zona lain (bukan zona sekarang)', () => {
    const menu = buildMenu(driver('READY', ZONES[1] ?? null, 3), ZONES);

    expect(labels(menu)).toEqual(['Istirahat', 'OFF', 'Pindah ke Zona A', 'Pindah ke Zona C']);
  });

  it.each(['BREAK', 'UNRESPONSIVE'] as const)('%s: ON di tiap zona dan OFF', (status) => {
    expect(labels(buildMenu(driver(status), ZONES))).toEqual([
      'ON di Zona A',
      'ON di Zona B',
      'ON di Zona C',
      'OFF',
    ]);
  });

  it('BUSY: tanpa tombol dan mengingatkan menyelesaikan order', () => {
    const menu = buildMenu(driver('BUSY'), ZONES);

    expect(menu.rows).toEqual([]);
    expect(menu.text).toContain('Selesaikan order');
  });

  it('catatan hasil aksi tampil di teks', () => {
    expect(buildMenu(driver('OFF'), ZONES, 'Anda sekarang OFF.').text).toContain(
      'Anda sekarang OFF.',
    );
  });

  it('semua tombol punya callback yang valid dan muat 64 byte', () => {
    for (const status of ['OFF', 'READY', 'BREAK', 'UNRESPONSIVE', 'BUSY'] as const) {
      const menu = buildMenu(driver(status, ZONES[0] ?? null), ZONES);

      for (const { callback } of menu.rows.flat()) {
        expect(Buffer.byteLength(callback)).toBeLessThanOrEqual(MAX_CALLBACK_BYTES);
        expect(parseCallback(callback)).not.toBeNull();
      }
    }
  });
});
