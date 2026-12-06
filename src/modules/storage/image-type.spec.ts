import { contentTypeOfKey, detectImageType, extensionOf } from './image-type';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([1, 2, 3, 4]),
  Buffer.from('WEBPVP8 '),
]);

describe('detectImageType', () => {
  it('mengenali JPEG, PNG, dan WebP dari byte awalnya', () => {
    expect(detectImageType(JPEG)).toBe('jpeg');
    expect(detectImageType(PNG)).toBe('png');
    expect(detectImageType(WEBP)).toBe('webp');
  });

  it.each([
    ['skrip', Buffer.from('<script>alert(1)</script>')],
    ['PDF', Buffer.from('%PDF-1.7')],
    ['GIF', Buffer.from('GIF89a')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    [
      'RIFF bukan WebP (WAV)',
      Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WAVEfmt ')]),
    ],
    ['kosong', Buffer.alloc(0)],
    ['JPEG terpotong', Buffer.from([0xff, 0xd8])],
    ['PNG terpotong', PNG.subarray(0, 5)],
  ])('menolak %s', (_label, buffer) => {
    expect(detectImageType(buffer)).toBeNull();
  });
});

describe('contentTypeOfKey dan extensionOf', () => {
  it('memetakan ekstensi kunci ke Content-Type, tidak dikenal → octet-stream', () => {
    expect(contentTypeOfKey('drivers/d1/abc.jpg')).toBe('image/jpeg');
    expect(contentTypeOfKey('drivers/d1/abc.png')).toBe('image/png');
    expect(contentTypeOfKey('drivers/d1/abc.webp')).toBe('image/webp');
    expect(contentTypeOfKey('drivers/d1/abc.exe')).toBe('application/octet-stream');
    expect(extensionOf('jpeg')).toBe('jpg');
  });
});
