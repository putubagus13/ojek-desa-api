/** Hasil satu panggilan ke API Telegram, cukup untuk memutuskan sehat atau tidak. */
export interface ApiOutcome {
  ok: boolean;
  /** Kode galat Telegram (mis. 403, 429, 500) bila ada. */
  errorCode?: number;
  /** Galat jaringan (tidak ada respons dari Telegram sama sekali). */
  network?: boolean;
}

/**
 * Apakah hasil ini menandakan bot/koneksi bermasalah (FR-DSP-09). Galat yang hanya soal satu chat
 * (400 salah permintaan, 403 driver memblokir bot) bukan masalah bot dan tidak dihitung; yang dihitung:
 * jaringan putus, token ditolak (401), kena batas laju (429), dan galat server Telegram (5xx).
 */
export function isBotFailure(outcome: ApiOutcome): boolean {
  if (outcome.ok) return false;
  if (outcome.network) return true;
  const code = outcome.errorCode ?? 0;
  return code === 401 || code === 429 || code >= 500;
}

export interface HealthChange {
  healthy: boolean;
  lastError?: string;
}

/**
 * Menghitung kegagalan beruntun. Tiga gagal berturut-turut → tidak sehat; satu sukses → pulih.
 * Mengembalikan perubahan hanya saat keadaan berganti, supaya event `bot.health` tidak berulang.
 */
export class FailureCounter {
  private consecutive = 0;
  private unhealthy = false;

  constructor(private readonly threshold: number) {}

  get healthy(): boolean {
    return !this.unhealthy;
  }

  success(): HealthChange | null {
    this.consecutive = 0;
    if (!this.unhealthy) return null;
    this.unhealthy = false;
    return { healthy: true };
  }

  failure(reason: string): HealthChange | null {
    this.consecutive += 1;
    if (this.unhealthy || this.consecutive < this.threshold) return null;
    this.unhealthy = true;
    return { healthy: false, lastError: reason };
  }
}
