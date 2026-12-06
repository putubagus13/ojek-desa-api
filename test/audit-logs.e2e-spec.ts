import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { bearer, createUser, loginAs } from './helpers/factories';

interface ListBody {
  data: { id: string; action: string; entity: string; createdAt: string }[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

describe('GET /audit-logs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));

  async function ownerToken(): Promise<string> {
    await createUser(prisma, { username: 'owner', role: Role.OWNER });
    return bearer(await loginAs(app, 'owner'));
  }

  async function seedRows(): Promise<void> {
    const base = Date.now();
    await prisma.auditLog.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        action: i < 3 ? 'user.create' : 'shift.start',
        entity: i < 3 ? 'User' : 'AdminShift',
        entityId: `e-${i}`,
        createdAt: new Date(base - (10 - i) * 60_000),
      })),
    });
  }

  it('OWNER melihat daftar berpaginasi, terbaru lebih dulu', async () => {
    const token = await ownerToken();
    await seedRows();

    const res = await api()
      .get('/api/v1/audit-logs?pageSize=3')
      .set('Authorization', token)
      .expect(200);

    const body = res.body as ListBody;
    // 5 baris seed + 1 baris login milik OWNER sendiri.
    expect(body.meta).toMatchObject({ page: 1, pageSize: 3, total: 6, totalPages: 2 });
    expect(body.data).toHaveLength(3);
    const times = body.data.map((row) => Date.parse(row.createdAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it('menyaring berdasarkan action dan entity', async () => {
    const token = await ownerToken();
    await seedRows();

    const res = await api()
      .get('/api/v1/audit-logs?action=shift.start&entity=AdminShift')
      .set('Authorization', token)
      .expect(200);

    const body = res.body as ListBody;
    expect(body.meta.total).toBe(2);
    expect(body.data.every((row) => row.action === 'shift.start')).toBe(true);
  });

  it('menyaring berdasarkan rentang waktu', async () => {
    const token = await ownerToken();
    await seedRows();
    const from = new Date(Date.now() - 7.5 * 60_000).toISOString();

    const res = await api()
      .get(`/api/v1/audit-logs?action=shift.start&entity=AdminShift&from=${from}`)
      .set('Authorization', token)
      .expect(200);

    expect((res.body as ListBody).meta.total).toBe(2);
  });

  it.each([
    ['page=0'],
    ['pageSize=101'],
    ['page=abc'],
    ['from=bukan-tanggal'],
    ['from=2026-12-31T00:00:00Z&to=2026-01-01T00:00:00Z'],
  ])('query tidak valid "%s" → 400 VALIDATION_ERROR', async (query) => {
    const token = await ownerToken();

    const res = await api()
      .get(`/api/v1/audit-logs?${query}`)
      .set('Authorization', token)
      .expect(400);

    expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
  });

  it('ADMIN dan COORDINATOR ditolak (403), tanpa login 401', async () => {
    for (const role of [Role.ADMIN, Role.COORDINATOR]) {
      const username = `u-${role.toLowerCase()}`;
      await createUser(prisma, { username, role });
      const session = await loginAs(app, username);

      await api().get('/api/v1/audit-logs').set('Authorization', bearer(session)).expect(403);
    }
    await api().get('/api/v1/audit-logs').expect(401);
  });

  it('tidak ada jalan mengubah atau menghapus audit log lewat API', async () => {
    const token = await ownerToken();
    await seedRows();
    const [row] = await prisma.auditLog.findMany({ take: 1 });
    const before = await prisma.auditLog.count();

    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      await api()
        [method](`/api/v1/audit-logs/${row?.id ?? 'x'}`)
        .set('Authorization', token)
        .expect(404);
      await api()
        [method]('/api/v1/audit-logs')
        .set('Authorization', token)
        .expect((res) => {
          expect([404, 405]).toContain(res.status);
        });
    }
    expect(await prisma.auditLog.count()).toBe(before);
  });
});
