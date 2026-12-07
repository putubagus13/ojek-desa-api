import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';

/** FR-AUTH-07: elevation token hanya untuk aksi dispatch manual. */
export const ELEVATION_SCOPE = 'dispatch:manual';

/** Header tempat klien mengirim elevation token (disimpan di memori klien, tidak di localStorage). */
export const ELEVATION_HEADER = 'x-elevation-token';

const FINGERPRINT_LENGTH = 16;
const DERIVATION_LABEL = 'ojek-desa:elevation';

/**
 * Secret penandatangan elevation token. Bila `JWT_ELEVATION_SECRET` tidak diisi dipakai kunci turunan
 * dari secret access token (HMAC dengan label tetap): tetap berbeda dari secret access, sehingga access
 * token tidak pernah lolos sebagai elevation token dan sebaliknya, tanpa menambah variabel wajib.
 */
export function elevationSecret(accessSecret: string, explicit: string | undefined): string {
  return explicit ?? createHmac('sha256', accessSecret).update(DERIVATION_LABEL).digest('hex');
}

/**
 * Sidik jari hash PIN. Dimasukkan ke token agar token mati begitu PIN diganti atau direset, tanpa
 * kolom baru: hash PIN berubah setiap kali PIN ditetapkan (garam argon2 acak).
 */
export function keyFingerprint(dispatchKeyHash: string): string {
  return createHash('sha256').update(dispatchKeyHash).digest('hex').slice(0, FINGERPRINT_LENGTH);
}

const claimsSchema = z.object({
  sub: z.string().min(1),
  scope: z.literal(ELEVATION_SCOPE),
  jti: z.string().min(1),
  kf: z.string().length(FINGERPRINT_LENGTH),
  exp: z.number(),
});

export type ElevationClaims = z.infer<typeof claimsSchema>;

/** Membaca isi token yang tanda tangannya sudah valid; bentuk yang tidak dikenal → `null`. */
export function parseElevationClaims(payload: unknown): ElevationClaims | null {
  const parsed = claimsSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

export type ElevationVerdict = 'OK' | 'WRONG_USER' | 'KEY_CHANGED';

/** Token hanya berlaku untuk pemiliknya dan selama PIN-nya belum berubah. */
export function checkElevationBinding(
  claims: ElevationClaims,
  user: { id: string; dispatchKeyHash: string | null },
): ElevationVerdict {
  if (claims.sub !== user.id) return 'WRONG_USER';
  if (!user.dispatchKeyHash || keyFingerprint(user.dispatchKeyHash) !== claims.kf)
    return 'KEY_CHANGED';
  return 'OK';
}
