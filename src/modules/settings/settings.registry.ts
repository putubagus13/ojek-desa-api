import { z } from 'zod';
import { MAX_DISTANCE_METERS } from '../../common/constants/validation.constants';
import { defaultKmFares } from '../tariff/tariff.calculator';

/** Batas atas yang masuk akal; mencegah salah ketik (mis. nol kelebihan) merusak tarif. */
const MAX_RUPIAH = 100_000_000;
/** Panjang maksimum tabel tarif per km. */
export const MAX_TARIFF_KM = 100;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const rupiah = z.number().int().min(0).max(MAX_RUPIAH);
const meters = z.number().int().min(0).max(MAX_DISTANCE_METERS);
const clockTime = z.string().regex(HH_MM, 'harus berformat HH:mm, mis. 05:30');
const timeZone = z.string().refine(isValidTimeZone, 'zona waktu IANA tidak dikenal');
const intBetween = (min: number, max: number): z.ZodNumber => z.number().int().min(min).max(max);

type SettingGroup =
  'tariff' | 'dispatch' | 'auth' | 'alert' | 'driver' | 'service' | 'report' | 'app';

interface SettingDefinition<S extends z.ZodType> {
  schema: S;
  /** Nilai yang berlaku selama OWNER belum mengubahnya. */
  default: z.infer<S>;
  group: SettingGroup;
  description: string;
  unit?: string;
}

function define<S extends z.ZodType>(definition: SettingDefinition<S>): SettingDefinition<S> {
  return definition;
}

/**
 * Satu-satunya tempat yang mendefinisikan pengaturan: nama, tipe, batas nilai, dan nilai
 * bawaan (PRD bagian 6.3 dan 7.7). `dispatch.mode` sengaja tidak ada di sini karena mengubahnya
 * butuh Kunci Dispatch (S6). Jarak disimpan dalam meter dan uang dalam rupiah bulat.
 */
export const SETTINGS = {
  'tariff.kmFares': define({
    schema: z.array(rupiah).min(1).max(MAX_TARIFF_KM),
    default: defaultKmFares(),
    group: 'tariff',
    unit: 'rupiah per km',
    description:
      'Tarif tiap kilometer, berurutan: elemen pertama untuk sampai 1 km, kedua untuk di atas 1 sampai 2 km, dst. ' +
      'Jarak dibulatkan ke atas ke km penuh. Tiap km bebas diberi harga sendiri (tidak boleh turun dari km sebelumnya).',
  }),
  'tariff.beyondKmFare': define({
    schema: rupiah,
    default: 4_000,
    group: 'tariff',
    unit: 'rupiah per km',
    description: 'Tambahan per km untuk jarak di luar ujung tabel tariff.kmFares',
  }),
  'tariff.zoneLimitMeters': define({
    schema: meters,
    default: 10_000,
    group: 'tariff',
    unit: 'meter',
    description:
      'Batas zona: lebih jauh dari ini ditandai luar zona (dipakai dispatch), tidak mengubah tarif',
  }),
  'tariff.roundingStep': define({
    schema: intBetween(1, 100_000),
    default: 500,
    group: 'tariff',
    unit: 'rupiah',
    description:
      'Semua harga tarif harus kelipatan ini, dan hasil tarif dibulatkan ke atas ke kelipatannya',
  }),
  'tariff.talanganFee': define({
    schema: rupiah,
    default: 2_000,
    group: 'tariff',
    unit: 'rupiah',
    description: 'Fee talangan (driver menalangi belanja customer)',
  }),
  'tariff.talanganLimit': define({
    schema: rupiah,
    default: 100_000,
    group: 'tariff',
    unit: 'rupiah',
    description: 'Batas perkiraan belanja yang boleh ditalangi; di atasnya wajib transfer dulu',
  }),
  'dispatch.windowSec': define({
    schema: intBetween(5, 600),
    default: 30,
    group: 'dispatch',
    unit: 'detik',
    description: 'Lama jendela minat',
  }),
  'dispatch.fastAssignSec': define({
    schema: intBetween(1, 120),
    default: 10,
    group: 'dispatch',
    unit: 'detik',
    description: 'Penetapan cepat jika hanya ada satu peminat',
  }),
  'dispatch.scheduledWindowMin': define({
    schema: intBetween(1, 240),
    default: 30,
    group: 'dispatch',
    unit: 'menit',
    description: 'Jendela minat untuk order terjadwal',
  }),
  'dispatch.scheduledLeadMin': define({
    schema: intBetween(1, 1_440),
    default: 60,
    group: 'dispatch',
    unit: 'menit',
    description: 'Dispatch otomatis order terjadwal dibuka sekian menit sebelum waktu jemput',
  }),
  'dispatch.minReadyForOutOfZone': define({
    schema: intBetween(0, 50),
    default: 2,
    group: 'dispatch',
    unit: 'driver',
    description: 'Sisa driver READY minimal agar order luar zona boleh diambil',
  }),
  'auth.elevationMinutes': define({
    schema: intBetween(1, 60),
    default: 10,
    group: 'auth',
    unit: 'menit',
    description: 'Masa berlaku elevation token (Kunci Dispatch)',
  }),
  'alert.notHeadingMin': define({
    schema: intBetween(1, 120),
    default: 5,
    group: 'alert',
    unit: 'menit',
    description: 'Ditetapkan tetapi driver belum berangkat menjemput',
  }),
  'alert.noPickupMin': define({
    schema: intBetween(1, 240),
    default: 20,
    group: 'alert',
    unit: 'menit',
    description: 'Driver berangkat tetapi belum menandai jemput',
  }),
  'driver.idleCheckMin': define({
    schema: intBetween(10, 1_440),
    default: 120,
    group: 'driver',
    unit: 'menit',
    description: 'Seberapa lama standby sebelum driver ditanya "masih standby?"',
  }),
  'driver.idleAnswerMin': define({
    schema: intBetween(1, 60),
    default: 10,
    group: 'driver',
    unit: 'menit',
    description: 'Batas waktu driver menjawab pertanyaan standby',
  }),
  'service.openAt': define({
    schema: clockTime,
    default: '05:30',
    group: 'service',
    description: 'Jam layanan buka (zona waktu aplikasi)',
  }),
  'service.closeAt': define({
    schema: clockTime,
    default: '21:00',
    group: 'service',
    description: 'Jam layanan tutup (zona waktu aplikasi)',
  }),
  'report.slowConfirmMin': define({
    schema: intBetween(1, 240),
    default: 5,
    group: 'report',
    unit: 'menit',
    description:
      'Order dikonfirmasi lebih lama dari ini setelah dibuat dihitung terlambat di laporan shift',
  }),
  'app.timezone': define({
    schema: timeZone,
    default: 'Asia/Jakarta',
    group: 'app',
    description: 'Zona waktu tampilan dan reset kode harian (nama IANA, mis. Asia/Makassar)',
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]['schema']>;
export type SettingValues = { [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS, key);
}

/** Skema isi `values` pada `PUT /settings`: sebagian key saja, key tak dikenal ditolak. */
export const settingsPatchSchema = z.strictObject(
  Object.fromEntries(SETTING_KEYS.map((key) => [key, SETTINGS[key].schema.optional()])),
) as unknown as z.ZodType<Partial<SettingValues>>;
