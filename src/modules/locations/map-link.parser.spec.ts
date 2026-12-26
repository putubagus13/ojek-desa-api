import { parseMapLink } from './map-link.parser';

describe('parseMapLink', () => {
  it.each([
    [
      'bagikan lokasi WhatsApp (?q=)',
      'https://maps.google.com/?q=-5.230958,105.820786&entry=gps',
      -5.230958,
      105.820786,
    ],
    [
      'Google Maps URLs API (?query=)',
      'https://www.google.com/maps/search/?api=1&query=-5.2309,105.8207',
      -5.2309,
      105.8207,
    ],
    ['parameter ?ll=', 'https://maps.google.com/?ll=-5.2309,105.8207', -5.2309, 105.8207],
    [
      'titik tengah layar (/@lat,lng,zoom)',
      'https://www.google.com/maps/place/Pasar+Desa/@-5.1,105.1,17z',
      -5.1,
      105.1,
    ],
    [
      'pin (!3d!4d) menang atas titik tengah layar',
      'https://www.google.com/maps/place/X/@-5.1,105.1,15z/data=!3d-5.2309!4d105.8207',
      -5.2309,
      105.8207,
    ],
  ])('membaca koordinat dari %s', (_name, link, lat, lng) => {
    expect(parseMapLink(link)).toEqual({ kind: 'coordinates', point: { lat, lng } });
  });

  it.each(['https://maps.app.goo.gl/AbC123', 'https://goo.gl/maps/AbC123'])(
    'mengenali link pendek %s tanpa membacanya',
    (url) => {
      expect(parseMapLink(url)).toEqual({ kind: 'short', url });
    },
  );

  it.each([
    ['link pendek lewat http (wajib https)', 'http://maps.app.goo.gl/AbC123'],
    ['host di luar allowlist walau memuat koordinat', 'https://example.com/?q=-5.2,105.8'],
    ['titik 0,0 yang dikirim WhatsApp saat lokasi gagal', 'https://maps.google.com/?q=0,0'],
    ['lintang di luar rentang', 'https://maps.google.com/?q=91,105'],
    ['bujur di luar rentang', 'https://maps.google.com/?q=-5,181'],
    ['nama tempat tanpa koordinat', 'https://maps.google.com/?q=Pasar+Desa'],
    ['skema javascript:', 'javascript:alert(1)'],
    ['skema ftp:', 'ftp://maps.google.com/?q=-5,105'],
    ['bukan URL', 'bukan url'],
    ['teks kosong', ''],
  ])('menolak %s', (_name, link) => {
    expect(parseMapLink(link)).toEqual({ kind: 'invalid' });
  });
});
