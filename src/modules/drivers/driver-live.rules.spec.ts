import { DriverWorkStatus } from '@prisma/client';
import { compareLiveDrivers } from './driver-live.rules';

const at = (hour: number): Date => new Date(Date.UTC(2026, 11, 7, hour));
const driver = (name: string, workStatus: DriverWorkStatus, readySince: Date | null = null) => ({
  name,
  workStatus,
  readySince,
});

describe('compareLiveDrivers', () => {
  it('urutan status: READY, BUSY, BREAK, UNRESPONSIVE, OFF', () => {
    const sorted = [
      driver('a', 'OFF'),
      driver('b', 'UNRESPONSIVE'),
      driver('c', 'BREAK'),
      driver('d', 'BUSY'),
      driver('e', 'READY', at(8)),
    ].sort(compareLiveDrivers);

    expect(sorted.map((d) => d.workStatus)).toEqual([
      'READY',
      'BUSY',
      'BREAK',
      'UNRESPONSIVE',
      'OFF',
    ]);
  });

  it('sesama READY: yang paling lama menunggu di atas, walau namanya belakangan', () => {
    const sorted = [driver('Agus', 'READY', at(10)), driver('Zaki', 'READY', at(8))].sort(
      compareLiveDrivers,
    );

    expect(sorted.map((d) => d.name)).toEqual(['Zaki', 'Agus']);
  });

  it('sesama status selain READY: urut nama tanpa membedakan huruf besar kecil', () => {
    const sorted = [driver('budi', 'OFF'), driver('Agus', 'OFF'), driver('Citra', 'OFF')].sort(
      compareLiveDrivers,
    );

    expect(sorted.map((d) => d.name)).toEqual(['Agus', 'budi', 'Citra']);
  });

  it('READY dengan waktu sama jatuh ke urutan nama', () => {
    const sorted = [driver('Budi', 'READY', at(8)), driver('Agus', 'READY', at(8))].sort(
      compareLiveDrivers,
    );

    expect(sorted.map((d) => d.name)).toEqual(['Agus', 'Budi']);
  });
});
