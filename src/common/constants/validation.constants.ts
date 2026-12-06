export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;

export const PASSWORD_MIN_LENGTH = 10;
/** Batas atas mencegah request raksasa yang membebani argon2. */
export const PASSWORD_MAX_LENGTH = 128;

export const PERSON_NAME_MAX_LENGTH = 100;

/** Batas jarak yang masuk akal (1.000 km); mencegah salah ketik merusak tarif. */
export const MAX_DISTANCE_METERS = 1_000_000;
