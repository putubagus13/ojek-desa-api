import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createAdminOnShift, createDriver, createUserAndLogin } from './helpers/factories';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('isi-jpeg')]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('isi-png'),
]);
const MAX_BYTES = 2 * 1024 * 1024;

describe('Foto driver (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const upload = (
    auth: string,
    id: string,
    content: Buffer,
    filename = 'foto.jpg',
    contentType = 'image/jpeg',
  ): request.Test =>
    api()
      .post(`/api/v1/drivers/${id}/photo`)
      .set('Authorization', auth)
      .attach('file', content, { filename, contentType });
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const fileOf = async (id: string): Promise<string> => {
    const key = (await prisma.driver.findUniqueOrThrow({ where: { id } })).photoKey ?? '';
    return join(process.env.UPLOAD_DIR ?? '', key);
  };

  it('mengunggah lalu mengambil kembali foto yang sama dengan Content-Type dari isinya', async () => {
    const auth = await owner();
    const driver = await createDriver(prisma);

    const res = await upload(auth, driver.id, PNG, 'apa-saja.jpg', 'image/jpeg').expect(200);
    const photo = await api()
      .get(`/api/v1/drivers/${driver.id}/photo`)
      .set('Authorization', auth)
      .buffer(true)
      .parse(binary)
      .expect(200);

    expect((res.body as { data: { photoUrl: string } }).data.photoUrl).toBe(
      `/api/v1/drivers/${driver.id}/photo`,
    );
    expect(photo.headers['content-type']).toContain('image/png');
    expect(photo.headers['cache-control']).toContain('private');
    expect(photo.body).toEqual(PNG);
  });

  it('nama berkas dari klien tidak dipakai di penyimpanan', async () => {
    const driver = await createDriver(prisma);

    await upload(await owner(), driver.id, JPEG, '../../etc/passwd.jpg').expect(200);

    const key =
      (await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).photoKey ?? '';
    expect(key).toMatch(new RegExp(`^drivers/${driver.id}/[0-9a-f]{32}\\.jpg$`));
  });

  it('mengganti foto menghapus berkas lama', async () => {
    const auth = await owner();
    const driver = await createDriver(prisma);
    await upload(auth, driver.id, JPEG).expect(200);
    const oldFile = await fileOf(driver.id);

    await upload(auth, driver.id, PNG).expect(200);

    expect(existsSync(oldFile)).toBe(false);
    expect(existsSync(await fileOf(driver.id))).toBe(true);
  });

  it('menghapus foto: berkas hilang dan GET → 404 DRIVER_PHOTO_NOT_FOUND', async () => {
    const auth = await owner();
    const driver = await createDriver(prisma);
    await upload(auth, driver.id, JPEG).expect(200);
    const file = await fileOf(driver.id);

    await api().delete(`/api/v1/drivers/${driver.id}/photo`).set('Authorization', auth).expect(200);
    const res = await api()
      .get(`/api/v1/drivers/${driver.id}/photo`)
      .set('Authorization', auth)
      .expect(404);

    expect(existsSync(file)).toBe(false);
    expect(codeOf(res)).toBe('DRIVER_PHOTO_NOT_FOUND');
  });

  it.each([
    [
      'skrip yang menyamar jadi .jpg',
      Buffer.from('<script>alert(1)</script>'),
      'x.jpg',
      'image/jpeg',
    ],
    ['PDF', Buffer.from('%PDF-1.7 isi'), 'x.pdf', 'application/pdf'],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.svg', 'image/svg+xml'],
  ])(
    '%s → 400 FILE_TYPE_INVALID dan tidak ada yang tersimpan',
    async (_label, content, name, type) => {
      const driver = await createDriver(prisma);

      const res = await upload(await owner(), driver.id, content, name, type).expect(400);

      expect(codeOf(res)).toBe('FILE_TYPE_INVALID');
      expect(
        (await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).photoKey,
      ).toBeNull();
    },
  );

  it('tanpa berkas → 400 FILE_REQUIRED', async () => {
    const driver = await createDriver(prisma);

    const res = await api()
      .post(`/api/v1/drivers/${driver.id}/photo`)
      .set('Authorization', await owner())
      .expect(400);

    expect(codeOf(res)).toBe('FILE_REQUIRED');
  });

  it('lebih dari 2 MB → 413 PAYLOAD_TOO_LARGE; tepat 2 MB diterima', async () => {
    const auth = await owner();
    const driver = await createDriver(prisma);
    const padded = (size: number): Buffer =>
      Buffer.concat([JPEG, Buffer.alloc(size - JPEG.length)]);

    const tooBig = await upload(auth, driver.id, padded(MAX_BYTES + 1)).expect(413);
    await upload(auth, driver.id, padded(MAX_BYTES)).expect(200);

    expect(codeOf(tooBig)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('driver tidak ada → 404 dan berkas tidak tersimpan', async () => {
    const res = await upload(await owner(), 'tidak-ada', JPEG).expect(404);

    expect(codeOf(res)).toBe('DRIVER_NOT_FOUND');
  });

  it('akses: unggah/hapus hanya OWNER; baca untuk semua peran dashboard; tanpa login 401', async () => {
    const driver = await createDriver(prisma);
    await upload(await owner(), driver.id, JPEG).expect(200);
    const admin = await createAdminOnShift(app, prisma);
    const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

    await upload(admin.auth, driver.id, JPEG).expect(403);
    await api()
      .delete(`/api/v1/drivers/${driver.id}/photo`)
      .set('Authorization', admin.auth)
      .expect(403);
    await api()
      .get(`/api/v1/drivers/${driver.id}/photo`)
      .set('Authorization', admin.auth)
      .expect(200);
    await api()
      .get(`/api/v1/drivers/${driver.id}/photo`)
      .set('Authorization', coordinator.auth)
      .expect(200);
    await api().get(`/api/v1/drivers/${driver.id}/photo`).expect(401);
  });
});

/** Mengumpulkan respons biner utuh agar bisa dibandingkan byte per byte. */
function binary(
  res: request.Response,
  callback: (error: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}
