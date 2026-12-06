export type ImageType = 'jpeg' | 'png' | 'webp';

const SIGNATURES: readonly { type: ImageType; matches: (b: Buffer) => boolean }[] = [
  {
    type: 'jpeg',
    matches: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    type: 'png',
    matches: (b) =>
      b.length >= 8 &&
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    type: 'webp',
    matches: (b) =>
      b.length >= 12 &&
      b.toString('ascii', 0, 4) === 'RIFF' &&
      b.toString('ascii', 8, 12) === 'WEBP',
  },
];

/**
 * Jenis gambar menurut isi berkas. Nama berkas dan `Content-Type` dari klien sengaja diabaikan karena
 * keduanya bisa dipalsukan (mis. skrip bernama `.jpg`); hanya byte awal yang dipercaya.
 */
export function detectImageType(buffer: Buffer): ImageType | null {
  return SIGNATURES.find((signature) => signature.matches(buffer))?.type ?? null;
}

export const IMAGE_CONTENT_TYPES: Readonly<Record<ImageType, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const EXTENSIONS: Readonly<Record<ImageType, string>> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

export const extensionOf = (type: ImageType): string => EXTENSIONS[type];

/** Content-Type dari ekstensi kunci berkas (kunci dibuat server, jadi ekstensinya tepercaya). */
export function contentTypeOfKey(key: string): string {
  const entry = (Object.keys(EXTENSIONS) as ImageType[]).find((type) =>
    key.endsWith(`.${EXTENSIONS[type]}`),
  );
  return entry ? IMAGE_CONTENT_TYPES[entry] : 'application/octet-stream';
}
